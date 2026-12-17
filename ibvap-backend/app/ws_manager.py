from typing import Dict, List, Optional
from fastapi import WebSocket
import json


class ConnectionManager:
    def __init__(self):
        self._connections: Dict[WebSocket, List[str]] = {}

    @property
    def active(self) -> List[WebSocket]:
        return list(self._connections.keys())

    @active.setter
    def active(self, sockets: List[WebSocket]) -> None:
        self._connections = {ws: self._connections.get(ws, ["*"]) for ws in sockets}

    async def connect(self, ws: WebSocket, site_ids: Optional[List[str]] = None):
        await ws.accept()
        self._connections[ws] = list(site_ids) if site_ids else ["*"]

    def disconnect(self, ws: WebSocket):
        self._connections.pop(ws, None)

    def _site_allowed(self, ws: WebSocket, site_id: Optional[str]) -> bool:
        if not site_id:
            return True
        allowed = self._connections.get(ws, [])
        return "*" in allowed or site_id in allowed

    async def _send_json(self, message: dict, site_id: Optional[str] = None):
        dead = []
        payload = json.dumps(message, default=str)
        for ws in list(self._connections.keys()):
            if not self._site_allowed(ws, site_id):
                continue
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)

    async def broadcast(self, message: dict, site_id: Optional[str] = None):
        """Broadcast an arbitrary event envelope to authorized dashboard clients."""
        await self._send_json(message, site_id=site_id)

    async def broadcast_alert(self, alert_dict: dict):
        """Push a new alert to authorized connected dashboards within <=2s."""
        site_id = alert_dict.get("siteId") or alert_dict.get("site_id")
        await self._send_json({"event": "new_alert", "data": alert_dict}, site_id=site_id)

    async def broadcast_telemetry(self, telemetry_dict: dict, camera_sites: Optional[Dict[str, str]] = None):
        """Push real-time worker telemetry updates filtered by authorized site access."""
        dead = []
        raw_telem = telemetry_dict.get("worker_telemetry") or {}
        for ws in list(self._connections.keys()):
            allowed = self._connections.get(ws, [])
            if camera_sites and "*" not in allowed and isinstance(raw_telem, dict):
                filtered_telem = {
                    cid: data for cid, data in raw_telem.items()
                    if camera_sites.get(cid, "site-alpha") in allowed
                }
                msg = {
                    "event": "telemetry_update",
                    "data": {
                        **telemetry_dict,
                        "camera_workers": len(filtered_telem),
                        "worker_telemetry": filtered_telem,
                    },
                }
            else:
                msg = {"event": "telemetry_update", "data": telemetry_dict}
            try:
                await ws.send_text(json.dumps(msg, default=str))
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


manager = ConnectionManager()
