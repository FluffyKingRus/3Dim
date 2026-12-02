import base64, io, json, os, re, sys, time, urllib.request, urllib.parse, urllib.error, zipfile, hashlib, hmac
from pathlib import Path

FUNCTION = "d4ehuusjttpkdjdnch09"
RUNTIME_SA = "ajeaup3juftvpeuisl6n"
DEPLOY_SA = "ajebac1pvbl4r10dtb72"
GATEWAY = "d5d41j9qs7563hjr83ge"
BASE = "https://d5d41j9qs7563hjr83ge.wnq2w1o5.apigw.yandexcloud.net"
FUNCTION_API = "https://serverless-functions.api.cloud.yandex.net/functions/v1"
GATEWAY_API = "https://serverless-apigateway.api.cloud.yandex.net/apigateways/v1"
APP = BASE + "/?live=1"

def request(label, url, method="GET", token=None, data=None, form=None, expected=(200,), raw=False, extra_headers=None):
    headers = dict(extra_headers or {})
    body = None
    if token: headers["Authorization"] = "Bearer " + token
    if data is not None:
        body = json.dumps(data).encode()
        headers["Content-Type"] = "application/json"
    if form is not None:
        body = urllib.parse.urlencode(form).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers, method=method), timeout=70) as r:
            status, payload = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, payload = e.code, e.read()
    except Exception:
        raise RuntimeError(label + ": network failure") from None
    if status not in expected:
        # Cloud errors can contain configuration values. Never print response bodies.
        raise RuntimeError(label + ": HTTP " + str(status))
    if raw: return payload
    try: return json.loads(payload)
    except Exception: raise RuntimeError(label + ": invalid JSON") from None

def mask(s):
    if s:
        print("::add-mask::" + s.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A"), flush=True)

def wait_operation(op, token, label):
    for _ in range(100):
        if op.get("done"):
            if op.get("error"): raise RuntimeError(label + ": cloud operation failed (code " + str(op["error"].get("code", "?")) + ")")
            return op.get("response", {})
        time.sleep(4)
        op = request(label, "https://operation.api.cloud.yandex.net/operations/" + op["id"], token=token)
    raise RuntimeError(label + ": operation timed out")

def main():
    print("1. GitHub OIDC authorization", flush=True)
    audience = urllib.parse.quote("https://github.com/FluffyKingRus", safe="")
    oidc = request("GitHub OIDC", os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=" + audience, token=os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"])["value"]
    mask(oidc)
    iam = request("Yandex OIDC exchange", "https://auth.yandex.cloud/oauth/token", method="POST", form={
      "grant_type":"urn:ietf:params:oauth:grant-type:token-exchange",
      "requested_token_type":"urn:ietf:params:oauth:token-type:access_token",
      "audience":DEPLOY_SA,"subject_token":oidc,
      "subject_token_type":"urn:ietf:params:oauth:token-type:id_token"
    })["access_token"]
    mask(iam)
    print("2. Read previous function configuration (values never logged)", flush=True)
    query = urllib.parse.urlencode({"functionId":FUNCTION,"tag":"$latest"})
    old = request("Read existing version", FUNCTION_API+"/versions:byTag?"+query, token=iam)
    if old.get("functionId") != FUNCTION or not old.get("id"): raise RuntimeError("Previous version unavailable; refusing deployment")
    env = dict(old.get("environment") or {})
    secrets = old.get("secrets") or []
    secret_names = {s.get("environmentVariable") for s in secrets}
    for value in env.values():
        if isinstance(value,str) and value: mask(value)
    # Never overwrite a version if required settings cannot be copied securely.
    tg=env.get("TG_TOKEN","")
    admins=env.get("ADMIN_IDS","")
    if "TG_TOKEN" not in secret_names and not re.fullmatch(r"\d+:[A-Za-z0-9_-]{20,}",tg):
        raise RuntimeError("TG_TOKEN absent or masked; refusing deployment")
    if "ADMIN_IDS" not in secret_names and not re.fullmatch(r"\s*\d+(?:[\s,;]+\d+)*\s*",admins):
        raise RuntimeError("ADMIN_IDS absent or masked; refusing deployment")
    for k,v in env.items():
        if v in ("***","*****","<redacted>","[redacted]"): raise RuntimeError("Existing environment has redacted values; refusing deployment")
    desired = {"YDB_ENDPOINT":"grpcs://ydb.serverless.yandexcloud.net:2135",
               "YDB_DATABASE":"/ru-central1/b1gevaa5uchdltpos9ev/etnn009qj9sf7mhqphrb",
               "S3_BUCKET":"mid3dim-media"}
    for k,v in desired.items():
        if k not in secret_names: env[k]=v
    if tg and "TG_TOKEN" not in secret_names:
        bot = request("Telegram getMe","https://api.telegram.org/bot"+tg+"/getMe")
        if not bot.get("ok") or bot.get("result",{}).get("username","").lower()!="mid3dim_bot":
            raise RuntimeError("TG_TOKEN does not belong to @mid3dim_bot; refusing deployment")
    print("3. Publish new function version", flush=True)
    payload = io.BytesIO()
    with zipfile.ZipFile(payload,"w",zipfile.ZIP_DEFLATED) as z:
        for f in ("index.js","package.json","seed.json"):
            z.write(Path("backend")/f,f)
        z.write(Path("index.html"),"web/index.html")
        z.write(Path("backend/client-v107.js"),"web/client-v107.js")
        z.write(Path("backend/client-v108.js"),"web/client-v108.js")
        z.write(Path("backend/client-v109.js"),"web/client-v109.js")
        z.write(Path("backend/client-v110.js"),"web/client-v110.js")
        lock=Path("backend/package-lock.json")
        if lock.exists(): z.write(lock,"package-lock.json")
    body={"functionId":FUNCTION,"runtime":"nodejs22","entrypoint":"index.handler",
          "description":"3Dim backend 1.0.10 / "+os.environ.get("GITHUB_SHA","")[:12],
          "resources":{"memory":"536870912"},"executionTimeout":"30s","serviceAccountId":RUNTIME_SA,
          "content":base64.b64encode(payload.getvalue()).decode(),"environment":env,"secrets":secrets}
    for k in ("connectivity","namedServiceAccounts","logOptions","metadataOptions","mounts","storageMounts"):
        if old.get(k): body[k]=old[k]
    op=request("Create function version",FUNCTION_API+"/versions",method="POST",token=iam,data=body)
    version=wait_operation(op,iam,"Function deployment")
    print("Function version created:",version.get("id","confirmed"),flush=True)
    print("4. Update dedicated API Gateway specification",flush=True)
    paths={}
    routes={"/":["get"],"/index.html":["get"],"/backend/client-v107.js":["get"],"/backend/client-v108.js":["get"],"/backend/client-v109.js":["get"],"/backend/client-v110.js":["get"],"/api/health":["get"],"/api/catalog":["get"],"/api/session":["get"],"/api/contact":["get"],
            "/api/orders":["get","post"],"/api/orders/{id}":["get","put"],"/api/orders/{id}/notify":["post"],"/api/orders/{id}/messages/{messageId}/notify":["post"],"/api/orders/{id}/photos/{key}":["get"],"/api/reviews":["post"],"/api/admin":["get"],"/api/admin/stats":["get"],"/api/training":["post"],"/api/admin/training":["get"],"/api/admin/training/{id}":["put"],"/api/admin/notifications":["get","post"],
            "/api/admin/state/{section}":["put"],"/api/admin/orders/{id}":["put"],
            "/api/admin/reviews/{id}":["delete"],"/api/media/{key}":["get"],"/api/webhook":["post"]}
    for path,methods in routes.items():
        params=[{"name":p,"in":"path","required":True,"schema":{"type":"string"}} for p in re.findall(r"\{(\w+)\}",path)]
        paths[path]={}
        if params: paths[path]["parameters"]=params
        for method in methods+([] if path=="/api/webhook" else ["options"]):
            paths[path][method]={"operationId":method+"_"+(re.sub(r"[^a-zA-Z0-9]+","_",path).strip("_") or "home"),
                "responses":{"200":{"description":"Response"}},
                "x-yc-apigateway-integration":{"type":"cloud_functions","function_id":FUNCTION,
                    "service_account_id":RUNTIME_SA,"payload_format_version":"1.0","tag":"$latest"}}
    spec={"openapi":"3.0.0","info":{"title":"mid3dim","version":"1.0.10"},"paths":paths}
    op=request("Update gateway",GATEWAY_API+"/apigateways/"+GATEWAY,method="PATCH",token=iam,data={"updateMask":"openapiSpec","openapiSpec":json.dumps(spec)})
    wait_operation(op,iam,"Gateway deployment")
    print("5. Smoke tests: database, catalog, storage, anonymous access denied",flush=True)
    health=None
    for i in range(8):
        try:
            health=request("Health",BASE+"/api/health")
            if health.get("version")=="1.0.10" and health.get("statsSchema")==2 and health.get("build")==25 and health.get("trainingSchema")==1 and health.get("messageSchema")==1 and health.get("webHosting")==1 and health.get("checkoutSchema")==1 and health.get("notificationSchema")==3 and health.get("fixSchema")==1 and health.get("orderSchema")==2 and health.get("ok") and health.get("ydb") and health.get("storage") and health.get("telegramConfigured") and health.get("adminsConfigured"): break
        except RuntimeError:
            pass
        time.sleep(5)
    else: raise RuntimeError("Backend health check did not pass; inspect function logs")
    cleanup=health.get("testCleanup","pending")
    print("Test order cleanup: "+(cleanup if cleanup in ("removed","skipped","pending") else "unknown"),flush=True)
    if cleanup!="removed": print("::warning::Test order cleanup not applied; inspect exact order identity before removing",flush=True)
    # The published mini-app must be served from the gateway itself, not a redirect.
    html=request("Hosted mini app",BASE+"/?live=1",raw=True)
    js=request("Hosted mini app script",BASE+"/backend/client-v110.js",raw=True)
    if html!=Path("index.html").read_bytes() or js!=Path("backend/client-v110.js").read_bytes():
        raise RuntimeError("Gateway web assets do not match packaged build")
    print("Verified: HTML and JavaScript hosted on Yandex Cloud",flush=True)
    catalog=request("Catalog",BASE+"/api/catalog")
    if len(catalog.get("services",[]))!=8: raise RuntimeError("Catalog verification failed")
    for p in catalog.get("products",[]):
        if not p.get("photo","").startswith(BASE+"/api/media/"): raise RuntimeError("Invalid media URL")
        payload=request("Image read",p["photo"],raw=True)
        if len(payload)<20: raise RuntimeError("Media check failed")
    if catalog.get("trainingSchema")!=1 or not isinstance(catalog.get("courses"),list): raise RuntimeError("Training schema missing")
    request("Unauthenticated training denied",BASE+"/api/training",method="POST",data={},expected=(401,))
    request("Unauthenticated training inbox denied",BASE+"/api/admin/training",expected=(401,))
    request("Unauthenticated admin denied",BASE+"/api/admin",expected=(401,))
    request("Unauthenticated stats denied",BASE+"/api/admin/stats",expected=(401,))
    request("Unauthenticated notification diagnostics denied",BASE+"/api/admin/notifications",expected=(401,))
    request("Unauthenticated order denied",BASE+"/api/orders",method="POST",data={},expected=(401,))
    request("Unauthenticated order list denied",BASE+"/api/orders",expected=(401,))
    request("Unauthenticated order notifications denied",BASE+"/api/orders/test-order/notify",method="POST",data={},expected=(401,))
    request("Unauthenticated message notice denied",BASE+"/api/orders/test-order/messages/test-message/notify",method="POST",data={},expected=(401,))
    request("Unauthenticated private photo denied",BASE+"/api/orders/test-order/photos/"+("a"*64)+".jpg",expected=(401,))
    if catalog.get("orderSchema")!=2: raise RuntimeError("Order schema verification failed")
    print("Verified: YDB, initial catalog, image reads, protected endpoints",flush=True)
    if not tg or "TG_TOKEN" in secret_names:
        print("Telegram webhook setup skipped: token managed by Lockbox",flush=True)
    else:
        print("6. Configure Telegram bot after successful API tests",flush=True)
        root="https://api.telegram.org/bot"+tg+"/"
        existing=request("Webhook info",root+"getWebhookInfo")
        hook=BASE+"/api/webhook"
        if existing.get("result",{}).get("url") not in ("",hook): raise RuntimeError("Existing unrelated webhook; refusing to replace")
        secret=env.get("WEBHOOK_SECRET") or hmac.new(tg.encode(),b"mid3dim-webhook",hashlib.sha256).hexdigest()
        mask(secret)
        for method,data in [("setWebhook",{"url":hook,"secret_token":secret,"allowed_updates":["message"],"drop_pending_updates":False}),
                            ("setChatMenuButton",{"menu_button":{"type":"web_app","text":"Открыть 3Dim","web_app":{"url":APP}}})]:
            response=request("Telegram "+method,root+method,method="POST",data=data)
            if not response.get("ok"): raise RuntimeError("Telegram "+method+" failed")
        print("Telegram webhook and menu configured",flush=True)
    # Test the actual Yandex runtime's outbound Telegram connection, not only the CI runner.
    if tg and admins and "TG_TOKEN" not in secret_names and "ADMIN_IDS" not in secret_names:
        print("7. Test notification delivery through deployed function",flush=True)
        for n, admin_id in enumerate(dict.fromkeys(re.split(r"[\s,;]+", admins.strip())), 1):
            fields={"auth_date":str(int(time.time())),"user":json.dumps({"id":int(admin_id),"first_name":"3Dim deployment check"},separators=(",",":"))}
            check="\n".join(k+"="+v for k,v in sorted(fields.items()))
            key=hmac.new(b"WebAppData",tg.encode(),hashlib.sha256).digest()
            fields["hash"]=hmac.new(key,check.encode(),hashlib.sha256).hexdigest()
            init=urllib.parse.urlencode(fields)
            mask(init)
            try:
                test=request("Runtime notification test",BASE+"/api/admin/notifications",method="POST",data={"test":True},extra_headers={"X-Telegram-Init-Data":init})
                stage=test.get("stage","unknown")
                code=test.get("code","OK" if test.get("ok") else "UNKNOWN")
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}",str(stage)): stage="unknown"
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}",str(code)): code="UNKNOWN"
                phase=test.get("networkPhase","")
                if phase not in ("DNS","TCP","TLS","RESPONSE","HTTP"): phase=""
                print("Administrator #"+str(n)+": "+str(stage)+" / "+str(code)+(" / "+phase if phase else ""),flush=True)
                if not test.get("ok"): print("::warning::Telegram runtime notification check failed: "+str(stage)+" / "+str(code),flush=True)
            except RuntimeError as exc:
                print("::warning::Runtime notification endpoint: "+str(exc),flush=True)
    else:
        print("Runtime notification check skipped: configuration managed by Lockbox",flush=True)
    print("DEPLOYMENT CHECKS PASSED",flush=True)

if __name__=="__main__":
    try: main()
    except Exception as e:
        print("Deployment stopped: "+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr)
        sys.exit(1)
