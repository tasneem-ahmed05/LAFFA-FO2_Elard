
"""Person 4 — GUI Integration: FastAPI simulation and artifact endpoints."""

from dataclasses import asdict
from typing import Any, Literal
from uuid import UUID

from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path
from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

from orbitmind import ENV_VERSION, scenario
from .artifacts import Artifacts, IntegrationError, SCENARIOS
from .session import Sessions
from .bonus import experiment
from .speech import recognize


class Start(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    agent: Literal["q_learning", "sarsa", "expected_sarsa", "ensemble", "baseline", "crew", "hierarchy"] = "ensemble"

    scenario: Literal["normal", "low_battery", "cloudy", "outage", "stress", "clear", "emergency"] = "normal"

    seed: int = Field(default=20000, ge=0, le=2**53 - 1)

    policy_seed: int = Field(default=12345, ge=0, le=2**53 - 1)

    robustness: bool = False

    parameters: dict[str, Any] = Field(default_factory=dict)

    online_learning: bool = False


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")

    command_id: UUID

    expected_revision: StrictInt = Field(ge=0)

    op: Literal["step", "reset", "inject_emergency", "force_outage"]

    action: StrictInt | None = Field(default=None, ge=0, le=3)

    seed: StrictInt | None = Field(default=None, ge=0, le=2**53 - 1)

    duration: StrictInt | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def operation_fields(self):
        for name, operation in (
            ("action", "step"),
            ("seed", "reset"),
            ("duration", "force_outage")
        ):
            if getattr(self, name) is not None and self.op != operation:
                raise ValueError(f"{name} is only valid for {operation}")

        return self


def create_app(project=None):

    app = FastAPI(
        title="OrbitMind AI Simulation API",
        version="1.0.0",
        description=(
            "Person 4 — GUI Integration. "
            "Local inference and session-local online learning."
        )
    )

    artifacts = Artifacts() if project is None else Artifacts(project)

    sessions = Sessions(artifacts)

    app.state.sessions = sessions
    app.state.artifacts = artifacts

    @app.exception_handler(IntegrationError)
    async def integration_error(request, error):
        return JSONResponse(
            status_code=error.status,
            content={"detail": str(error)}
        )

    # ======================================
    # API Health
    # ======================================

    @app.get("/api/health")
    def health():
        return {
            "status": "ok",
            "environment_version": ENV_VERSION,
            "inference_only": False,
            "online_learning_supported": True
        }

    # ======================================
    # Agents and Scenarios
    # ======================================

    @app.get("/api/agents")
    def agents():
        return artifacts.catalog()

    @app.get("/api/scenarios")
    def scenarios():
        return [
            {
                "id": name,
                "config": asdict(scenario(name)),
                "signature": scenario(name).signature
            }
            for name in SCENARIOS
        ]

    # ======================================
    # Simulation Sessions
    # ======================================

    @app.post("/api/sessions", status_code=201)
    def start(body: Start):
        return sessions.create(body.model_dump())

    @app.get("/api/sessions/{session_id}")
    def current(session_id: UUID):
        return sessions.get(str(session_id)).read()

    @app.post("/api/sessions/{session_id}/commands")
    def command(session_id: UUID, body: Command):
        return sessions.get(
            str(session_id)
        ).command(body.model_dump())

    @app.get("/api/sessions/{session_id}/replay")
    def replay_record(session_id: UUID):
        session = sessions.get(str(session_id))

        with session.lock:
            return session.env.export_replay()

    @app.delete("/api/sessions/{session_id}", status_code=204)
    def delete(session_id: UUID):
        sessions.delete(str(session_id))

    # ======================================
    # Academic Results
    # ======================================

    @app.get("/api/results")
    def result_catalog():
        return artifacts.datasets()

    @app.get("/api/learning-curves")
    def curves(
        offset: int = Query(0, ge=0),
        limit: int = Query(100, ge=1, le=1000)
    ):
        return artifacts.read_result(
            "person4/learning_curves.csv",
            offset,
            limit
        )

    @app.get("/api/results/{dataset_id:path}")
    def result(
        dataset_id: str,
        offset: int = Query(0, ge=0),
        limit: int = Query(100, ge=1, le=1000)
    ):
        return artifacts.read_result(
            dataset_id,
            offset,
            limit
        )

    # ======================================
    # Frontend and Static Assets
    # ======================================


    @app.get("/api/bonus/experiment")
    def run_experiment(
        kind: Literal["crew", "hierarchy", "adaptive", "online"],
        seed: int = Query(42, ge=0, le=9999),
    ):
        return experiment(kind, seed)

    app.post("/api/bonus/voice")(recognize)

    static = Path(__file__).resolve().parent / "static"

    if static.is_dir():

        app.mount(
            "/static",
            StaticFiles(directory=static),
            name="static"
        )

        @app.get("/", include_in_schema=False)
        def mission_control():
            return FileResponse(static / "index.html")

    return app


app = create_app()
