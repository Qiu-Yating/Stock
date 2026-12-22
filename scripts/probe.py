import json,urllib.request,time,datetime as d
S="AVAV KTOS RCAT ONDS UMAC RKLB ASTS SPCX SPACE SPX PL VSAT IRDM GSAT CRWD PANW FTNT ZS OKTA CYBR NET VRT ETN GEV MPWR POWL AVGO MRVL GLW OC META SNAP VUZI KOPN GOOGL MOD NVT TSLA SYM TER ISRG ROK SERV MSFT AMZN ORCL AMD INTC NTAP PSTG P STX WDC NVDA SMCI DELL HPE TSM GFS UMC TSEM SNDK SIMO MU VSH LFUS BELFB TTMI SANM ROG CRDO ALAB SMTC APH LITE COHR POET AAOI CIEN FN AAPL QCOM SWKS QRVO AMKR ASX AMAT LRCX KLAC ASML LAES ARQQ IONQ QUBT RGTI QBTS".split()
for s in S:
    try:
        r=json.load(urllib.request.urlopen(urllib.request.Request(f"https://query1.finance.yahoo.com/v8/finance/chart/{s}?range=10d&interval=1d",headers={"User-Agent":"Mozilla/5.0"}),timeout=20))["chart"]["result"][0]
        c=[x for x in r["indicators"]["quote"][0]["close"] if x]
        print("Q",s,"|",r["meta"].get("longName"),"|",d.datetime.utcfromtimestamp(r["timestamp"][-1]).date(),len(c),round((c[-1]/c[-2]-1)*100,2))
    except Exception as e: print("Q",s,"FAIL",e)
    time.sleep(.6)
