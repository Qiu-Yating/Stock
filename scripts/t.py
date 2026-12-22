import sys,json,datetime as d;sys.path.insert(0,'scripts')
import fetch_futures as f
f.main();x=json.load(open('data/futures.json'));print("Q N",len(x['bars']),x['bars'][-1]);c={(b[0],b[1]):b for b in x['bars']}
f.main();print("Q 第二次",len(json.load(open('data/futures.json'))['bars']))
for s in 'ND':
    for q in (d.date(2026,12,22),d.date(2026,12,21),d.date(2026,12,18)):
        b={};f.from_report(b,q,s,'202701');print("Q R",s,q,[v[0]==c.get(k) for k,v in b.items()])
b={};f.from_report(b,d.date(2026,12,23),'N','202701');print("Q 進行中",b)
