import h,time
def sv(P,tag,s): h.save('',f'{P}_{tag}',s)
# ---- 48x22 many-long
n='tb1'; P='many-long_48x22'
s=h.start(n,48,22,'many-long'); s=h.read(n); sv(P,'initial',s)
for i in range(5): s=h.keys(n,'down')
sv(P,'down5',s); print('down5 focus line:',[l for l in s.split('\n') if '▶' in l])
s,i=h.goto_option(n,'▶ 6.'); print('total downs to option 6:',5+i)
s=h.paste(n,h.LONG); sv(P,'custom_long_input',s)
s=h.keys(n,'shift+down'); sv(P,'custom_pagedown',s)
s=h.keys(n,'shift+down'); sv(P,'custom_pagedown2',s)
s=h.keys(n,'esc'); sv(P,'custom_esc',s)
for i in range(6): s=h.keys(n,'tab')
sv(P,'tab_review',s)
for i in range(3): s=h.keys(n,'tab')
sv(P,'tab_tables',s)
for i in range(3): s=h.keys(n,'tab')
sv(P,'tab_topology_preview',s)
h.kill(n)
# ---- 48x40
n='tb2'; P='many-long_48x40'
s=h.start(n,48,40,'many-long'); s=h.read(n); sv(P,'initial',s)
s,i=h.goto_option(n,'▶ 6.'); print('48x40 downs',i)
s=h.paste(n,h.LONG); sv(P,'custom_long_input',s)
h.kill(n)
# ---- 100x18
n='tb3'; P='many-long_100x18'
s=h.start(n,100,18,'many-long'); s=h.read(n); sv(P,'initial',s); h.kill(n)
# ---- natural, one-huge 48x30
n='tb4'; P='natural-12q_48x30'
s=h.start(n,48,30,'natural-12q'); s=h.read(n); sv(P,'initial',s); h.kill(n)
n='tb5'; P='one-huge_48x30'
s=h.start(n,48,30,'one-huge'); s=h.read(n); sv(P,'initial',s)
for i in range(3): s=h.keys(n,'down')
sv(P,'down3',s); h.kill(n)
# ---- one-huge 46x33
n='tb6'; P='one-huge_46x33'
s=h.start(n,46,33,'one-huge'); s=h.read(n); sv(P,'initial',s)
for i in range(6): s=h.keys(n,'down',settle=0.45)
u=0
while 'Before I change anything' not in s and u<30:
    s=h.keys(n,'up',settle=0.45); u+=1
sv(P,'up_to_prompt_top',s); print('one-huge 46x33: down 6, up',u)
h.kill(n)
