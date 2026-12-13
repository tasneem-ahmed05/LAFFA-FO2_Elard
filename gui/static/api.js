// Person 4 — GUI Integration: same-origin transport only.
export async function request(path,body) {
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),15000);
  try {
    const response=await fetch('/api/'+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:controller.signal});
    const data=await response.json();
    if(!response.ok)throw new Error(typeof data.detail==='string'?data.detail:'Request validation failed');
    return data;
  } finally {clearTimeout(timeout);}
}
export const api = {
  start(settings) {
    return request('sessions', {...settings, robustness: settings.scenario !== 'normal' || Object.keys(settings.parameters).length > 0});
  },
  step(frame) {
    return request(`sessions/${frame.session_id}/commands`, {
      command_id: crypto.randomUUID(), expected_revision: frame.revision, op: 'step',
    });
  },
  read: id => request('sessions/' + id),
  remove: id => fetch('/api/sessions/' + id, {method: 'DELETE', keepalive: true}).catch(() => {}),
};
