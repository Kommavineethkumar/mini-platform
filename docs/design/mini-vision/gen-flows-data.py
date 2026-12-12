import re,json,sys
src=open(sys.argv[1]).read().splitlines()
area=None;flows=[]
for l in src:
    if l.startswith('## '): area=l[3:].strip(); continue
    m=re.match(r'\|\s*([A-Z0-9]+(?:-[A-Z]+)?-\d+)\s*\|(.*)\|\s*$',l)
    if not m: continue
    cells=[c.strip() for c in m.group(2).split('|')]
    if len(cells)!=4: print('bad',l[:80]);continue
    name,steps,where,hub=cells
    hub=hub.strip('`')
    if hub=='sidebar': hub='sidebar.html'
    flows.append(dict(id=m.group(1),area=area,name=name,steps=[s.strip() for s in steps.split('→')],where=where,isNew=where.startswith('new'),page=hub))
ids=[f['id'] for f in flows]; assert len(ids)==len(set(ids))
out='/* Generated from FLOWS.md. Do not edit by hand. */\nwindow.MINI_FLOWS = '+json.dumps(flows,ensure_ascii=False,indent=0)+';\n'
open(sys.argv[2],'w').write(out)
from collections import Counter
print(len(flows),Counter(f['page'] for f in flows))
