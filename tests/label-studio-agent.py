"""Prueba opcional en macOS. La cola temporal envía sus bytes a loopback."""
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid

def check_job(job_id, downloaded):
    source = Path(__file__).resolve().parents[1] / "print-agent" / "agent.py"
    spec = importlib.util.spec_from_file_location("print_agent", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    queue = "PL_Studio_QA_" + uuid.uuid4().hex[:12]
    ppd = "/Library/Printers/PPDs/Contents/Resources/BY-480BT.ppd"
    with tempfile.TemporaryDirectory() as tmp, socket.socket() as receiver:
        root = Path(tmp)
        receiver.bind(("127.0.0.1", 0))
        receiver.listen(1)
        receiver.settimeout(35)
        captured = bytearray()
        def receive():
            stream, _ = receiver.accept()
            with stream:
                while chunk := stream.recv(65536):
                    captured.extend(chunk)
        server = threading.Thread(target=receive, daemon=True)
        server.start()
        device = "socket://127.0.0.1:" + str(receiver.getsockname()[1])
        subprocess.run(["/usr/sbin/lpadmin","-p",queue,"-E","-v",device,"-P",ppd],check=True)
        try:
            (root/"agent.json").write_text(json.dumps({"origin":"http://127.0.0.1:3218",
                "token":os.environ["PL_QA_STUDIO_TOKEN"],"printer":queue}))
            (root/"spool").mkdir()
            agent = module.Agent(root)
            deadline = time.monotonic() + 35
            while time.monotonic() < deadline:
                agent.cycle()
                row = agent.db.execute("select * from jobs where id=?", (job_id,)).fetchone()
                if row and row["notified"] == "completed":
                    break
                time.sleep(.3)
            else:
                raise RuntimeError("CUPS no confirmó el trabajo virtual")
            server.join(3)
            assert (root/"spool"/(job_id+".pdf")).read_bytes() == downloaded.read_bytes()
            assert b"BITMAP" in captured and b"PRINT" in captured, "Falta el raster del controlador Beeprt"
        finally:
            subprocess.run(["/usr/sbin/lpadmin","-x",queue],check=True)

if __name__ == "__main__":
    check_job(str(uuid.UUID(sys.argv[1])), Path(sys.argv[2]))
