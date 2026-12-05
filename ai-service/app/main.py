"""FastAPI entrypoint for the NDIP AI Risk Assessment Microservice."""

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import logging
import math
import os
from typing import Any, Optional

from fastapi import FastAPI, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes.assam_48h import router as assam_48h_router
from app.api.routes.flood import router as flood_router
from app.api.routes.rainfall import router as rainfall_router
from app.schemas.flood_schema import HealthResponse
from app.services.assam_48h_service import Assam48hPredictionService
from app.services.flood_service import FloodPredictionService


def _sanitize_for_json(obj: Any) -> Any:
    """Recursively converts non-finite floats or non-JSON objects into safe strings."""
    if isinstance(obj, float):
        if math.isnan(obj):
            return "NaN"
        if math.isinf(obj):
            return "Infinity" if obj > 0 else "-Infinity"
        return obj
    if isinstance(obj, dict):
        return {k: _sanitize_for_json(v) for k, v in obj.items() if k != "ctx"}
    if isinstance(obj, (list, tuple)):
        return [_sanitize_for_json(v) for v in obj]
    if isinstance(obj, (str, int, bool)) or obj is None:
        return obj
    return str(obj)


def create_app(
    artifacts_dir: Optional[str] = None,
    assam_48h_artifacts_dir: Optional[str] = None,
    assam_48h_threshold: Optional[float] = None,
    enable_background_refresh: Optional[bool] = None,
) -> FastAPI:
    """Application factory loading flood prediction models once via lifespan."""
    resolved_artifacts_dir = artifacts_dir if artifacts_dir is not None else os.getenv("FLOOD_MODEL_DIR")
    resolved_assam_dir = (
        assam_48h_artifacts_dir
        if assam_48h_artifacts_dir is not None
        else os.getenv("ASSAM_48H_MODEL_DIR")
    )
    if enable_background_refresh is None:
        raw_bg = os.getenv("ASSAM_48H_BACKGROUND_REFRESH", "true").strip().lower()
        bg_refresh_enabled = raw_bg not in ("0", "false", "no", "off")
    else:
        bg_refresh_enabled = bool(enable_background_refresh)

    logger = logging.getLogger(__name__)

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        service = FloodPredictionService(artifacts_dir=resolved_artifacts_dir)
        service.load_model()
        application.state.flood_service = service

        assam_service = Assam48hPredictionService(
            artifacts_dir=resolved_assam_dir,
            threshold=assam_48h_threshold,
        )
        assam_service.load_model()
        application.state.assam_48h_service = assam_service

        refresh_task: Optional[asyncio.Task] = None
        if bg_refresh_enabled and assam_service.is_ready:
            interval = assam_service._resolver.river_service.refresh_interval_seconds

            async def _assam_refresh_loop() -> None:
                while True:
                    try:
                        await asyncio.to_thread(assam_service.refresh_live_sources, False)
                    except asyncio.CancelledError:
                        raise
                    except Exception as exc:
                        logger.warning("Assam 48h periodic live refresh failed: %s", exc)
                    await asyncio.sleep(interval)

            refresh_task = asyncio.create_task(_assam_refresh_loop())

        try:
            yield
        finally:
            if refresh_task is not None:
                refresh_task.cancel()
                try:
                    await refresh_task
                except asyncio.CancelledError:
                    pass

    application = FastAPI(
        title="National Disaster Intelligence Platform - AI Service",
        description="Flood risk classification microservice backed by the Phase 4 baseline model.",
        version="1.0.0",
        lifespan=lifespan,
    )

    origins = [
        o.strip()
        for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:5000").split(",")
        if o.strip()
    ]
    application.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def _health_payload(request: Request, response: Response) -> HealthResponse:
        service: Optional[FloodPredictionService] = getattr(request.app.state, "flood_service", None)
        loaded = bool(service and service.is_ready)
        if not loaded:
            response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return HealthResponse(
            status="ok" if loaded else "degraded",
            service="AI Risk Assessment Service (FastAPI)",
            model_status="ready" if loaded else "unavailable",
            model_loaded=loaded,
            model_identifier=service.model_identifier if loaded else None,
            timestamp=datetime.now(timezone.utc).isoformat(),
        )

    @application.get("/health", response_model=HealthResponse, tags=["Health"])
    def health_check(request: Request, response: Response) -> HealthResponse:
        return _health_payload(request, response)

    @application.get("/api/health", response_model=HealthResponse, tags=["Health"])
    def legacy_health_check(request: Request, response: Response) -> HealthResponse:
        return _health_payload(request, response)

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content={"detail": _sanitize_for_json(exc.errors())},
        )

    application.include_router(flood_router)
    application.include_router(assam_48h_router)
    application.include_router(rainfall_router)
    return application


app = create_app()
