export function autoColumns(n,w,h,gap){
 const max=Math.min(n,n<=16&&w/h<2.65?4:n,Math.max(1,Math.floor((w+gap)/(296+gap))))
 const preferred=n<=3?n:n===4?2:n<=6?3:n<=8?4:n===9?3:n<=16?4:Math.ceil(Math.sqrt(n*w/h/1.35))
 let best=1,score=Infinity
 for(let c=1;c<=max;c++){
  const r=Math.ceil(n/c),cw=(w-gap*(c-1))/c,ch=(h-gap*(r-1))/r
  const ratio=cw/Math.max(245,ch)
  const penalty=Math.abs(Math.log(ratio/1.28))+.7*(r*c-n)/n+Math.max(0,245-ch)/135+(c===preferred?0:.36)
  if(penalty<score){best=c;score=penalty}
 }
 return best
}
