import json, hashlib, sys
a=json.load(open(sys.argv[1])); b=json.load(open(sys.argv[2]))
EXP={'/export','/export-page','/export.html','/export.html?x=1','/src/sessions/continuity-bundle.mjs','/src/sessions/session-storage.mjs','/src/sessions/session-storage.mjs?v=2','/src/sessions/video-store.mjs'}
strip=lambda h:{k:v for k,v in h.items() if k!='x-robots-tag'}
bad=[]
for p in sorted(a):
    x,y=a[p],b[p]
    if x['status']!=y['status'] or strip(x['headers'])!=strip(y['headers']) or (x['sha']!=y['sha'] and p not in EXP) or (p in EXP and x['sha']==y['sha']):
        bad.append(p); print('DIFF',p,'\n  A',x,'\n  B',y)
art='../kinelab-07ec-deploy/artifact/'
want={'/export':'export.html','/export-page':'export.html','/export.html':'export.html','/src/sessions/continuity-bundle.mjs':'src/sessions/continuity-bundle.mjs','/src/sessions/session-storage.mjs':'src/sessions/session-storage.mjs','/src/sessions/video-store.mjs':'src/sessions/video-store.mjs','/src/sessions/continuity-export-page.mjs':'src/sessions/continuity-export-page.mjs','/src/sessions/export-helpers.mjs':'src/sessions/export-helpers.mjs','/src/sessions/zip-store.mjs':'src/sessions/zip-store.mjs','/src/settings/settings-schema.mjs':'src/settings/settings-schema.mjs'}
ok=sum(b[p]['sha']==hashlib.sha256(open(art+f,'rb').read()).hexdigest()[:16] for p,f in want.items())
print(f'{len(a)} paths; {len(bad)} unexpected differences; export paths matching 07eccea9 artifact: {ok} of {len(want)}')
sys.exit(1 if bad or ok!=len(want) else 0)
