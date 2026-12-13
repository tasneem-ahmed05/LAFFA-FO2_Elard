"""Person 4 — GUI Integration: API and core-equivalence checks."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
import copy
import json
from pathlib import Path
import random
import tempfile
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient
from orbitmind import SatelliteEnv, scenario, replay, Action
from ensemble_person4 import EnsembleAgent
from gui.app import create_app
from gui.artifacts import Artifacts, PROJECT, MODEL_FILES
from gui.session import Policy


class BackendTests(unittest.TestCase):
    def setUp(self):
        self.app = create_app()
        self.client = TestClient(self.app)

    def start(self, **kwargs):
        r = self.client.post('/api/sessions', json=kwargs)
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()

    def command(self, frame, op='step', **kwargs):
        return self.client.post(f"/api/sessions/{frame['session_id']}/commands", json={
            'command_id': str(uuid4()), 'expected_revision': frame['revision'], 'op': op, **kwargs})

    def test_load_all_agents(self):
        self.assertTrue(all(r['available'] for r in self.client.get('/api/agents').json()))
        for name in (*MODEL_FILES, 'ensemble', 'baseline'):
            f = self.start(agent=name)
            self.assertEqual(f['next_decision']['controller'], name)
            self.assertEqual(len(f['models']), 3 if name == 'ensemble' else 0 if name == 'baseline' else 1)

    def test_serialization_and_reset(self):
        f = self.start(seed=8)
        self.assertEqual(len(f['snapshot']['state']), 8)
        self.assertEqual(f['readable']['state_named']['battery'], 6)
        selected = f['next_decision']['selected_action']
        f = self.command(f).json()
        reset = self.command(f, 'reset', seed=8).json()
        self.assertEqual(reset['snapshot']['tick'], 0)
        self.assertEqual(selected, reset['next_decision']['selected_action'])
        self.assertEqual(reset['transition'], None)

    def test_step_matches_core_and_cached_decision(self):
        f = self.start(seed=20001)
        core = SatelliteEnv(); core.reset(seed=20001)
        action = f['next_decision']['selected_action']['id']
        state, reward, done, trunc, snap = core.step(action)
        after = self.command(f).json()
        t = after['transition']
        self.assertEqual(t['executed_decision'], f['next_decision'])
        self.assertEqual(t['executed_action']['id'], action)
        self.assertEqual(t['pre_snapshot'], f['snapshot'])
        self.assertEqual(t['post_snapshot'], json.loads(json.dumps(snap)))
        self.assertEqual(t['reward'], reward)
        self.assertAlmostEqual(t['reward'], sum(t['reward_terms'].values()))
        self.assertAlmostEqual(after['snapshot']['total_reward'], reward)

    def test_get_is_pure_and_models_frozen(self):
        f = self.start()
        s = self.app.state.sessions.get(f['session_id'])
        before = [(m.agent.rng.getstate(), dict(m.agent.q_table)) for m in s.policy.members]
        for _ in range(3):
            self.assertEqual(self.client.get('/api/sessions/'+s.id).json(), f)
        self.assertEqual(before, [(m.agent.rng.getstate(), dict(m.agent.q_table)) for m in s.policy.members])
        m = s.policy.members[0].agent
        n = len(m.q_table); self.assertEqual(m.get_q_values('unseen'), (0.,)*4)
        self.assertEqual(n, len(m.q_table))
        with self.assertRaises(TypeError): m.q_table['x'] = (1,)*4
        with self.assertRaises(RuntimeError): m.update(None)

    def test_ensemble_matches_original_recommendations_and_rng(self):
        f = self.start(seed=17)
        s = self.app.state.sessions.get(f['session_id'])
        agents = [MODEL_FILES[n][0](seed=12345) for n in MODEL_FILES]
        for a, n in zip(agents, MODEL_FILES): a.load(PROJECT/'models'/MODEL_FILES[n][1])
        original = EnsembleAgent(agents)
        while not f['snapshot']['terminated']:
            state = s.env.state(); valid = s.env.valid_actions()
            selected = original.select_action(state, valid)
            self.assertEqual(int(selected), f['next_decision']['selected_action']['id'])
            for a, member in zip(agents, s.policy.members):
                self.assertEqual(a.rng.getstate(), member.agent.rng.getstate())
            counts = {}
            for rec in f['next_decision']['recommendations']:
                name = rec['action']['name']; counts[name] = counts.get(name, 0)+1
            self.assertEqual(counts, f['next_decision']['votes'])
            f = self.command(f).json()

    def test_majority_and_both_tie_rules(self):
        f = self.start(); policy = self.app.state.sessions.get(f['session_id']).policy
        state = ('fixture',)
        for values, expected, method in [
            ([[0,4,0,1],[0,3,0,2],[0,1,0,20]],1,'majority'),
            ([[0,4,0,1],[5,0,0,0],[0,1,0,20]],3,'sum_q_values'),
            ([[3,0,0,0],[0,3,0,0],[0,0,0,3]],0,'lowest_action_id')]:
            for m, row in zip(policy.members, values): m.agent.q_table = {state: row}
            d=policy.decide(state, (Action.IDLE,Action.CAPTURE,Action.RECHARGE),0)
            self.assertEqual(d['selected_action']['id'], expected)
            self.assertEqual(d['selection_method'], method)

    def test_terminal_stops_and_replay_matches(self):
        f = self.start(agent='baseline', scenario='clear', robustness=True)
        while not f['snapshot']['terminated']: f = self.command(f).json()
        self.assertIsNone(f['next_decision'])
        self.assertEqual(self.command(f).status_code,409)
        record = self.client.get(f"/api/sessions/{f['session_id']}/replay").json()
        self.assertEqual(json.loads(json.dumps(replay(record).snapshot())),f['snapshot'])

    def test_battery_failure(self):
        f = self.start(agent='baseline',parameters={'initial_battery':1},robustness=True)
        f = self.command(f, action=0).json()
        self.assertTrue(f['snapshot']['terminated'])
        self.assertEqual(f['snapshot']['termination_reason'],'battery_depleted')
        self.assertLess(f['transition']['reward_terms']['failure'],0)

    def test_all_scenarios_and_custom_validation(self):
        for row in self.client.get('/api/scenarios').json():
            f = self.start(scenario=row['id'],robustness=True)
            self.assertEqual(f['snapshot']['config'],row['config'])
        for params in ({'horizon':7},{'horizon':246},{'unknown':1},{'cloud_probability':2},{'initial_battery':True}):
            self.assertEqual(self.client.post('/api/sessions',json={'parameters':params,'robustness':True}).status_code,422)
        self.assertEqual(self.client.post('/api/sessions',json={'scenario':'cloudy'}).status_code,409)

    def test_four_independent_sessions(self):
        frames=[self.start(agent=n,seed=7) for n in (*MODEL_FILES,'ensemble')]
        sessions=[self.app.state.sessions.get(f['session_id']) for f in frames]
        self.assertEqual(len({id(s.env) for s in sessions}),4)
        self.assertEqual(frames[0]['snapshot'],frames[3]['snapshot'])
        self.command(frames[0])
        self.assertTrue(all(s.env.snapshot()['tick']==0 for s in sessions[1:]))
        self.assertIsNot(sessions[0].policy.members[0].agent,sessions[3].policy.members[0].agent)

    def test_concurrent_duplicate_and_stale_commands(self):
        f=self.start(); path=f"/api/sessions/{f['session_id']}/commands"
        body={'command_id':str(uuid4()),'expected_revision':0,'op':'step'}
        with ThreadPoolExecutor(max_workers=4) as pool:
            rows=list(pool.map(lambda _:self.client.post(path,json=body),range(4)))
        self.assertTrue(all(r.status_code==200 for r in rows))
        self.assertTrue(all(r.json()==rows[0].json() for r in rows))
        self.assertEqual(rows[0].json()['snapshot']['tick'],1)
        body['command_id']=str(uuid4())
        self.assertEqual(self.client.post(path,json=body).status_code,409)

    def test_invalid_manual_action_keeps_environment_rules(self):
        f=self.start(); r=self.command(f,action=2)
        self.assertEqual(r.status_code,200)
        t=r.json()['transition']
        self.assertEqual(t['reward_terms']['invalid'],-2)
        self.assertEqual(t['executed_action']['name'],'TRANSMIT')
        self.assertEqual(self.command(r.json(),action=True).status_code,422)
        self.assertEqual(self.command(r.json(),action=4).status_code,422)

    def test_intervention_keeps_clock_and_reward(self):
        f=self.start(agent='baseline',scenario='clear',robustness=True)
        changed=self.command(f,'inject_emergency').json()
        self.assertEqual(changed['snapshot']['tick'],0)
        self.assertIsNone(changed['transition']['reward'])
        self.assertEqual(changed['snapshot']['total_reward'],0)
        self.assertEqual(self.command(changed,'inject_emergency').status_code,409)

    def test_saved_results_and_learning_curves(self):
        self.assertEqual(len(self.client.get('/api/results').json()),56)
        r=self.client.get('/api/results/person4/comparison.csv').json()
        self.assertEqual(r['total_rows'],25)
        self.assertEqual(r['rows'][0]['average_reward'],'44.494')
        self.assertEqual(self.client.get('/api/learning-curves').json()['total_rows'],30)
        self.assertEqual(len(self.client.get('/api/results/q_learning_history.csv?offset=10&limit=2').json()['rows']),2)
        self.assertEqual(self.client.get('/api/results/no.csv').status_code,404)
        self.assertEqual(self.client.get('/api/results/q_learning_history.csv?limit=0').status_code,422)

    def test_missing_and_corrupt_model(self):
        with tempfile.TemporaryDirectory() as folder:
            c=TestClient(create_app(folder))
            self.assertEqual(c.post('/api/sessions',json={}).status_code,503)
            models=Path(folder)/'models';models.mkdir()
            (models/'q_learning_model.json').write_text('{bad',encoding='utf-8')
            self.assertEqual(c.post('/api/sessions',json={'agent':'q_learning'}).status_code,503)

    def test_bad_request_missing_session_delete(self):
        self.assertEqual(self.client.post('/api/sessions',json={'seed':True}).status_code,422)
        self.assertEqual(self.client.post('/api/sessions',json={'seed':-1}).status_code,422)
        self.assertEqual(self.client.get('/api/sessions/'+str(uuid4())).status_code,404)
        f=self.start();self.assertEqual(self.client.delete('/api/sessions/'+f['session_id']).status_code,204)
        self.assertEqual(self.client.get('/api/sessions/'+f['session_id']).status_code,404)


if __name__=='__main__': unittest.main()
