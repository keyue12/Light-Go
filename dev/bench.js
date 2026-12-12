const fs=require('fs'),path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const s=html.indexOf('/*==CORE_START==*/'),e=html.indexOf('/*==CORE_END==*/');
const CORE=new Function(html.slice(s,e)+'; return CORE;')();
const v=12,bits=2,cell=8;
const cap=CORE.capacity(v,bits,1);
const plen=Math.min(cap.plenMax,300);
const payload=new Uint8Array(plen);for(let i=0;i<plen;i++)payload[i]=(i*11)&255;
const g=CORE.buildGrid(v,bits,1,{fid:1,idx:3,total:9,plen,chunk:cap.plenMax},payload);
function make(W,H){
  const q=4,img=new Uint8ClampedArray(W*H*4);
  const pal=CORE.PALETTES[bits].map(x=>[parseInt(x.slice(1,3),16),parseInt(x.slice(3,5),16),parseInt(x.slice(5,7),16)]);
  const total=g.size+q*2;
  const px=(W*0.85)/total;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const off=(W-px*total)/2;const mx=Math.floor((x-off)/px)-q,my=Math.floor((y-off)/px)-q;
    let c=[255,255,255];
    if(mx>=0&&my>=0&&mx<g.size&&my<g.size)c=pal[g.grid[my*g.size+mx]]||[0,0,0];
    const o=(y*W+x)*4;const n=(Math.random()-0.5)*8;
    img[o]=c[0]+n;img[o+1]=c[1]+n;img[o+2]=c[2]+n;img[o+3]=255;
  }
  return img;
}
for(const W of [1280,1024,960,800]){
  const H=W;
  const img=make(W,H);
  let ok=0,sum=0,best=1e9;
  for(let i=0;i<25;i++){
    const t0=process.hrtime.bigint();
    const r=CORE.decodeFrame(img,W,H,{});
    const t1=process.hrtime.bigint();
    const ms=Number(t1-t0)/1e6;
    if(r)ok++;
    if(i>4){sum+=ms;if(ms<best)best=ms;}
  }
  console.log(W+'x'+H+' 成功 '+ok+'/25  平均 '+(sum/20).toFixed(1)+'ms 最快 '+best.toFixed(1)+'ms');
}
