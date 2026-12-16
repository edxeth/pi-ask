import h,time
n='tpan'; P='many-long_46x18'
h.start(n,46,18,'many-long')
for i in range(5): s=h.keys(n,'tab')
k=0
while '┌' not in h.formpart(s) and k<30:
    s=h.keys(n,'down',settle=0.45); k+=1
print('Tab x5 then Down x',k,'until a diagram line shows')
h.save('',f'{P}_preview_pan0',s); pan0=s; print(s)
r1=h.raw(n,'>',settle=0.7); h.save('',f'{P}_preview_pan_right1',r1); print(r1)
l1=h.raw(n,'<',settle=0.7); h.save('',f'{P}_preview_pan_left1',l1); print('pan_left1 == pan0:',l1==pan0)
r2=h.raw(n,'>',settle=0.7); r3=h.raw(n,'>',settle=0.7); print('second > after clamp unchanged:', r3==r2)
h.raw(n,'<',settle=0.5)
# ] still scrolls the region
b=h.keys(n,']',settle=0.6); print('] scrolls:', b!=pan0)
h.keys(n,'[',settle=0.6)
# offset resets on focus change: pan, move focus to option 2 and back
h.raw(n,'>',settle=0.5)
for i in range(40):
    s=h.keys(n,'down',settle=0.45)
    if '▶ 2.' in s: break
for i in range(40):
    s=h.keys(n,'up',settle=0.45)
    if '▶ 1.' in s: break
# scroll to the diagram again
k=0
while '┌' not in h.formpart(s) and k<30:
    s=h.keys(n,'down',settle=0.45); k+=1
h.save('',f'{P}_preview_pan_reset_after_focus_move',s); print('after focus 1->2->1 the diagram is at offset 0 (no ‹):', '‹' not in h.formpart(s)); print(s)
h.kill(n)
