# One cell. Notebook settings: Accelerator "GPU T4 x2", Internet on.
# It never finishes: it keeps Ollama and the tunnel running and restarts
# either one if it stops. Stop the cell to stop everything.
import gc, http.client, json, os, re, subprocess, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODELS = ["gemma3:12b", "qwen2.5vl:7b"]   # COLLECT_MODEL, VISION_MODEL
# How many models stay on the GPUs at once. 2 when both fit (ollama ps must
# say "100% GPU" for each). 1 for a large model: the other is then loaded
# when a stage asks for it, which takes a minute, once.
LOADED = 2
PORT = 41434                              # the public port; pick another number if it is taken
TOKEN = "put-a-long-random-word-here"     # the same value goes in .env as LOCAL_AI_API_KEY

OLLAMA = 11434   # Ollama, reachable only inside the notebook
DOOR = 11500     # what the tunnel shows the outside: Ollama behind the token
BORE = "v0.6.0"

def say(text):
    print(time.strftime("%H:%M:%S"), text, flush=True)

def get(url, timeout=10):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as answer:
            return answer.read().decode()
    except Exception:
        return ""

# The door: passes a request to Ollama when it carries the token, and waits
# for the answer however long it takes.
class Door(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def reply(self, status, body, kind="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", kind or "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def relay(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path != "/" and self.headers.get("Authorization") != f"Bearer {TOKEN}":
            return self.reply(401, b'{"error":"wrong or missing key: LOCAL_AI_API_KEY must be the notebook\'s TOKEN"}')
        try:
            ollama = http.client.HTTPConnection("127.0.0.1", OLLAMA, timeout=None)
            ollama.request(self.command, self.path, body, {"Content-Type": self.headers.get("Content-Type") or "application/json"})
            answer = ollama.getresponse()
            self.reply(answer.status, answer.read(), answer.getheader("Content-Type"))
        except Exception as error:
            self.reply(502, json.dumps({"error": f"Ollama did not answer: {error}"}).encode())

    do_GET = do_POST = relay

    def log_message(self, *args):
        pass

def start_ollama():
    env = dict(os.environ, OLLAMA_HOST=f"127.0.0.1:{OLLAMA}", OLLAMA_CONTEXT_LENGTH="16384",
               OLLAMA_KEEP_ALIVE="-1", OLLAMA_MAX_LOADED_MODELS=str(LOADED), OLLAMA_NUM_PARALLEL="1")
    process = subprocess.Popen(["ollama", "serve"], env=env, stdout=open("ollama.log", "a"), stderr=subprocess.STDOUT)
    for _ in range(60):
        if "Ollama is running" in get(f"http://127.0.0.1:{OLLAMA}/"):
            break
        time.sleep(1)
    return process

class DoorServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

def start_tunnel():
    return subprocess.Popen(["./bore", "local", str(DOOR), "--local-host", "127.0.0.1", "--to", "bore.pub", "--port", str(PORT)],
                            stdout=open("tunnel.log", "w"), stderr=subprocess.STDOUT)

# What the tunnel last wrote, without the colour codes.
def tunnel_said(lines=6):
    try:
        text = re.sub(r"\x1b\[[0-9;]*m", "", open("tunnel.log", errors="replace").read())
    except OSError:
        return ""
    return "\n".join(text.strip().splitlines()[-lines:])

# True once the tunnel says it is listening. It can run and not be connected.
def tunnel_up(wait=30):
    for _ in range(wait):
        if tunnel.poll() is not None:
            return False
        if "listening at" in tunnel_said(50):
            return True
        time.sleep(1)
    return False

# Loads a model onto the GPU and keeps it there, so no call waits for a load.
def warm(model):
    request = urllib.request.Request(
        f"http://127.0.0.1:{OLLAMA}/api/generate",
        json.dumps({"model": model, "prompt": "Say hi", "stream": False, "keep_alive": -1, "options": {"num_predict": 4}}).encode(),
        {"Content-Type": "application/json"},
    )
    try:
        urllib.request.urlopen(request, timeout=900).read()
        return True
    except Exception as error:
        # Ollama's own words are in the body of its answer and in its log.
        said = error.read().decode(errors="replace")[:600] if hasattr(error, "read") else ""
        say(f"could not load {model}: {error} {said}")
        print("".join(open("ollama.log", errors="replace").readlines()[-25:]), flush=True)
        return False

# --- run ---
if not os.path.exists("/usr/local/bin/ollama"):
    subprocess.run("apt-get install -y -qq zstd pciutils && curl -fsSL https://ollama.com/install.sh | sh", shell=True, check=True)
if not os.path.exists("bore"):
    subprocess.run(f"curl -fsSL https://github.com/ekzhang/bore/releases/download/{BORE}/bore-{BORE}-x86_64-unknown-linux-musl.tar.gz | tar xz", shell=True, check=True)

subprocess.run(["pkill", "-f", "ollama"])   # an Ollama left by an earlier run of this cell still holds its models
subprocess.run(["pkill", "-f", "bore local"])
time.sleep(2)
ollama = start_ollama()
for model in MODELS:
    say(f"pulling {model}")
    subprocess.run(["ollama", "pull", model], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for model in MODELS[:LOADED]:
    warm(model)
print(subprocess.run(["ollama", "ps"], capture_output=True, text=True).stdout)   # PROCESSOR must say GPU, not CPU

# A door left by an earlier run of this cell still holds the port: close it.
for earlier in [thing for thing in gc.get_objects() if isinstance(thing, ThreadingHTTPServer)]:
    earlier.shutdown()
    earlier.server_close()
threading.Thread(target=DoorServer(("127.0.0.1", DOOR), Door).serve_forever, daemon=True).start()
tunnel = start_tunnel()
if not tunnel_up():
    tunnel.kill()
    raise SystemExit(f"The tunnel did not connect to bore.pub. If it says the port is in use, change PORT. It said:\n{tunnel_said(20)}")
say(tunnel_said(1))
outside = "Ollama is running" in get(f"http://bore.pub:{PORT}/", 20)
say(f"asked from this notebook, http://bore.pub:{PORT} {'answers' if outside else 'does NOT answer (it may still answer from your machine: run check there)'}")

print(f"\nIn .env:\n  LOCAL_AI_BASE_URL=http://bore.pub:{PORT}\n  LOCAL_AI_API_KEY={TOKEN}\n", flush=True)

misses = 0
seen = False   # whether the outside test has worked at all from this notebook
tick = 0
while True:
    time.sleep(30)
    tick += 1
    if ollama.poll() is not None:
        say("Ollama stopped: starting it again")
        ollama = start_ollama()
        for model in MODELS[:LOADED]:
            warm(model)
    # The tunnel is tested from the outside, the way the collector uses it.
    if "Ollama is running" in get(f"http://bore.pub:{PORT}/", 20):
        seen, misses = True, 0
    elif seen:
        misses += 1
    if tunnel.poll() is not None or misses >= 3:
        say(f"the tunnel stopped: starting it again. It had said: {tunnel_said(2)}")
        tunnel.kill()
        tunnel = start_tunnel()
        say("the tunnel is back" if tunnel_up() else f"the tunnel did not connect: {tunnel_said(3)}")
        misses = 0
    if tick % 20 == 0:
        loaded = subprocess.run(["ollama", "ps"], capture_output=True, text=True).stdout.strip().splitlines()[1:]
        say(f"running; {len(loaded)} model(s) loaded; http://bore.pub:{PORT}; outside test {'ok' if seen and not misses else 'not passing'}")
