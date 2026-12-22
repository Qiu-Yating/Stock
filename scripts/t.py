import sys,json,datetime as d;sys.path.insert(0,'scripts')
import fetch_futures as f
f.main();x=json.load(open('data/futures.json'));print("Q N",len(x['bars']),x['updated']);print("Q J",json.dumps(x))
c={(b[0],b[1]):b for b in x['bars']}
for s in 'ND':
    for q in (d.date(2026,12,22),d.date(2026,12,18)):
        b={};f.from_report(b,q,s);print("Q R",s,q,{k:v for k,v in b.items()},[v[0]==c.get(k) for k,v in b.items()])
b={};f.from_report(b,d.date(2026,12,23),'N');print("Q R 進行中夜盤",b)
