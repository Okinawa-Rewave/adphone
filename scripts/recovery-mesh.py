"""Bridge two headless pages to the Pi project's simulated BLE v2 gateways over stdio.

The transport and radio are simulated. No Bluetooth adapter, network, hardware,
persistent database or field identity is used. See docs/recovery.md.
"""
import json
from pathlib import Path
import sys

lpwa = Path(sys.argv[1]).resolve()
if not (lpwa / "mesh" / "gateway.py").is_file():
    raise SystemExit("Pass the path to the Pi repository's lpwa directory")
sys.path.insert(0, str(lpwa))

from mesh.gateway import MeshGateway
from mesh.reliable import ReliableRouter
from mesh.store import Store
from sim.engine import Simulator
from sim.radio import RadioParams
from sim.scenarios import line


def run():
    packets = {1: [], 3: []}
    gateways, stores = {}, {}
    radio = RadioParams(shadowing_sigma_db=0, fading_sigma_db=0, packet_error_rate=0)

    def router(ctx):
        return ReliableRouter(
            ctx, hop_limit=3, group_key=bytes(range(32)), startup_announce_spread=100.0,
            node_name=f"Pi{ctx.address}",
            on_event=lambda e, i: gateways[ctx.address].on_event(e, i),
        )

    def notify(addr, data):
        if addr in packets:
            packets[addr].append(list(data))

    sim = Simulator(line(3, radio.nominal_range_m(margin_db=8.0)), router, radio, seed=7)
    try:
        for addr, node in sim.nodes.items():
            stores[addr] = Store(":memory:")
            gateway = MeshGateway(
                node, node.router, stores[addr],
                lambda data, n=addr: notify(n, data),
                info={"name": f"Pi{addr}", "routing": "routed", "group": True},
                retry_base=60, wall=lambda: sim.now,
            )
            gateways[addr] = gateway
            node.deliver = gateway.on_deliver
            gateway.start()
        sim.run(110.0)  # Let the three gateways announce themselves.
        for line_in in sys.stdin:
            cmd = json.loads(line_in)
            if "write" in cmd:
                gateways[cmd["addr"]].on_ble_write(bytes(cmd["write"]))
            if "relay" in cmd:
                sim.nodes[2].alive = cmd["relay"]
            if "seconds" in cmd:
                sim.run(sim.now + cmd["seconds"])
            print(json.dumps(packets), flush=True)
            for buffer in packets.values():
                buffer.clear()
    finally:
        for store in stores.values():
            store.close()


if __name__ == "__main__":
    run()
