"""Deploy only the explicitly designated disposable diagnostic function."""
import base64, io, json, os, re, sys, urllib.parse, zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from deploy import request, mask, wait_operation, FUNCTION_API, DEPLOY_SA, RUNTIME_SA

TARGET = "d4errvbmommq31iovf42"
PRODUCTION = "d4ehuusjttpkdjdnch09"

def main():
    if TARGET == PRODUCTION: raise RuntimeError("Refusing to touch production")
    audience = urllib.parse.quote("https://github.com/FluffyKingRus", safe="")
    oidc = request("GitHub OIDC", os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]+"&audience="+audience,token=os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"])["value"]
    mask(oidc)
    iam = request("Yandex OIDC exchange","https://auth.yandex.cloud/oauth/token",method="POST",form={
        "grant_type":"urn:ietf:params:oauth:grant-type:token-exchange",
        "requested_token_type":"urn:ietf:params:oauth:token-type:access_token",
        "audience":DEPLOY_SA,"subject_token":oidc,
        "subject_token_type":"urn:ietf:params:oauth:token-type:id_token"
    })["access_token"]
    mask(iam)
    old=request("Read diagnostic function configuration",FUNCTION_API+"/versions:byTag?"+urllib.parse.urlencode({"functionId":TARGET,"tag":"$latest"}),token=iam)
    if old.get("functionId")!=TARGET or not old.get("id"): raise RuntimeError("Diagnostic function version not found; no changes made")
    if old.get("serviceAccountId")!=RUNTIME_SA: raise RuntimeError("Unexpected diagnostic service account; no changes made")
    env=dict(old.get("environment") or {})
    secrets=old.get("secrets") or []
    names=set(env)|{s.get("environmentVariable") for s in secrets}
    for v in env.values():
        if isinstance(v,str) and v: mask(v)
    if any(v in ("***","*****","<redacted>","[redacted]") for v in env.values()): raise RuntimeError("Environment values redacted; refusing deployment")
    if not names.intersection({"TG_TOKEN","TELEGRAM_BOT_TOKEN","BOT_TOKEN","TOKEN"}): raise RuntimeError("No supported Telegram token binding; use TG_TOKEN")
    if not names.intersection({"TG_ID","TELEGRAM_ID","CHAT_ID","ADMIN_ID","ADMIN_IDS"}): raise RuntimeError("No supported chat ID binding; use TG_ID")
    payload=io.BytesIO()
    with zipfile.ZipFile(payload,"w",zipfile.ZIP_DEFLATED) as z:
        z.write(Path(__file__).with_name("index.js"),"index.js")
    body={"functionId":TARGET,"runtime":"nodejs22","entrypoint":"index.handler","description":"Isolated 3Dim outbound network diagnostic","resources":{"memory":"134217728"},"executionTimeout":"40s","serviceAccountId":RUNTIME_SA,"content":base64.b64encode(payload.getvalue()).decode(),"environment":env,"secrets":secrets}
    for k in ("connectivity","logOptions","metadataOptions"):
        if old.get(k): body[k]=old[k]
    op=request("Deploy diagnostic only",FUNCTION_API+"/versions",method="POST",token=iam,data=body)
    version=wait_operation(op,iam,"Diagnostic deployment")
    print("Diagnostic function version deployed:",version.get("id","confirmed"),flush=True)
    result=request("Invoke private diagnostic","https://functions.yandexcloud.net/"+TARGET,method="POST",token=iam,data={})
    if result.get("diagnostic")!="3dim-isolated-v1": raise RuntimeError("Unexpected diagnostic response")
    safe={"diagnostic":"3dim-isolated-v1","secrets":{k:bool(result.get("secrets",{}).get(k)) for k in ("token_present","token_format_valid","chat_id_present")}}
    for key in ("yandex","google","telegram","sendMessage"):
        item=result.get(key)
        if item is None: safe[key]=None;continue
        safe[key]={k:v for k,v in item.items() if k in ("stage","error","ms","connected","http","telegram_ok","error_code") and (isinstance(v,(bool,int)) or v is None or isinstance(v,str) and re.fullmatch(r"[A-Z0-9_]{1,40}",v))}
        if key=="telegram": safe[key]["expected_bot"]=item.get("bot")=="mid3dim_bot"
    print(json.dumps(safe,indent=2,ensure_ascii=False),flush=True)
    with open(os.environ["GITHUB_STEP_SUMMARY"],"a",encoding="utf-8") as f:
        f.write("## Isolated 3Dim notification diagnostic\n\n"+chr(96)*3+"json\n"+json.dumps(safe,indent=2,ensure_ascii=False)+"\n"+chr(96)*3+"\n")
if __name__=="__main__":
    try: main()
    except Exception as e:
        print("Diagnostic stopped: "+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr)
        sys.exit(1)
