import sys,h
fx,cols,rows=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
n=f'tw{fx[:2]}{cols}x{rows}'; P=f'{fx}_{cols}x{rows}'
h.start(n,cols,rows,fx)
h.walk2(n,P)
h.kill(n)
