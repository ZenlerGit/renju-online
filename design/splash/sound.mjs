// 音效：全部现算，没有用素材。时间和 scene.js 一致
import fs from 'node:fs'; const SR=48000,N=SR*3,L=new Float32Array(N),R=new Float32Array(N); let sd=11; const rnd=()=>((sd=(sd*16807)%2147483647)/2147483647)*2-1;
const put=(at,len,pan,f)=>{const s0=Math.round(at*SR),gl=Math.cos((pan+1)*Math.PI/4),gr=Math.sin((pan+1)*Math.PI/4);for(let i=0;i<len*SR&&s0+i<N;i++){const v=f(i/SR);if(s0+i>=0){L[s0+i]+=v*gl;R[s0+i]+=v*gr;}}};
// 棋子拍在木盘上：脆的一声加木头的闷响
const clack=(at,g,pan,p=1)=>put(at,0.22,pan,(t)=>g*(rnd()*Math.exp(-t*900)*0.9+Math.sin(6.283*2350*p*t)*Math.exp(-t*150)*0.5+Math.sin(6.283*1240*p*t)*Math.exp(-t*95)*0.55+Math.sin(6.283*410*p*t)*Math.exp(-t*50)*0.5+Math.sin(6.283*(95+60*Math.exp(-t*40))*t)*Math.exp(-t*22)*0.55));
const whoosh=(at,len,g,f0,f1)=>{let a=0,b=0;put(at,len,0,(t)=>{const u=t/len,f=f0+(f1-f0)*u,k=2*Math.sin(Math.PI*f/SR);const x=rnd();a+=k*b;b+=k*(x-a-0.7*b);return g*b*Math.sin(Math.PI*u)**2;});};
const bell=(at,g,f,d)=>put(at,1.4,0.1,(t)=>g*Math.min(1,t*400)*[[1,1],[2.01,0.45],[3.02,0.22],[4.7,0.1]].reduce((s,[m,a])=>s+a*Math.sin(6.283*f*m*t)*Math.exp(-t*d*(0.7+m*0.45)),0));
const pop=(at,g,f)=>put(at,0.12,0,(t)=>g*Math.sin(6.283*f*(1+t*5)*t)*Math.exp(-t*38));
[[0.2,6,-0.1,1],[0.45,5,0.5,1.12],[0.69,6,0.1,0.95],[0.92,5,-0.4,1.08]].forEach(([t,n,pan,p],b)=>{for(let i=0;i<n;i++)clack(t+i*0.024,i?0.42:1.05,pan+rnd()*0.2,p*(1+rnd()*0.05));});
put(1.016,0.6,0,(t)=>0.42*Math.sin(6.283*(62+70*Math.exp(-t*25))*t)*Math.exp(-t*8)); whoosh(0.98,0.42,0.5,500,3200);
bell(1.46,0.3,1318.5,4.2); bell(1.46,0.16,1975.5,4.8); bell(1.5,0.1,2637,5);
for(let i=0;i<5;i++)pop(1.9+i*0.035,0.15,[523,587,659,784,880][i]); clack(2.38,0.6,0,0.9); bell(2.38,0.12,1760,7); whoosh(2.48,0.46,0.42,2600,700); pop(2.88,0.14,1046);
let m=0;for(let i=0;i<N;i++){L[i]=Math.tanh(L[i]*1.1);R[i]=Math.tanh(R[i]*1.1);m=Math.max(m,Math.abs(L[i]),Math.abs(R[i]));} const fade=(i)=>Math.min(1,(N-i)/(SR*0.06)); const b=Buffer.alloc(44+N*4); b.write('RIFF');b.writeUInt32LE(36+N*4,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(SR,24);b.writeUInt32LE(SR*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(N*4,40);
for(let i=0;i<N;i++){b.writeInt16LE(L[i]/m*0.8*fade(i)*32767|0,44+i*4);b.writeInt16LE(R[i]/m*0.8*fade(i)*32767|0,46+i*4);} fs.writeFileSync('sound.wav',b);
