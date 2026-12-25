// お絵描き帳の「撮影スタジオ」＝照明の映り込み・床の影・背景・視点の動き。画像のダウンロードは無く、すべてその場で作る
import * as THREE from 'three';

// 映り込みの元＝白い部屋に大きな発光板を吊ったもの。暗い帯を残すと、塗装の面の流れが見える
export function studioEnvironment(renderer){
  const s=new THREE.Scene();
  const add=(w,h,x,y,z,k,tint=0xffffff)=>{ const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h), new THREE.MeshBasicMaterial({color:new THREE.Color(tint).multiplyScalar(k),side:THREE.DoubleSide})); m.position.set(x,y,z); m.lookAt(0,0,0); s.add(m); };
  const room=new THREE.Mesh(new THREE.SphereGeometry(30,48,24), new THREE.ShaderMaterial({side:THREE.BackSide,
    vertexShader:'varying vec3 p; void main(){ p=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader:'varying vec3 p; void main(){ float y=normalize(p).y; float k=y<0. ? mix(.10,.50,smoothstep(0.,-.35,y)) : mix(.10,.30,smoothstep(.0,.6,y)); gl_FragColor=vec4(vec3(k)*vec3(1.,.985,.96),1.); }'}));
  s.add(room);
  add(9,20, 0,14,0, 5.5);             // 天井の大きな板
  add(26,3.4, 16,8.5,0, 5.5);         // 左右の横長の帯＝側面に1本の流れる光
  add(26,3.4,-16,8.5,0, 4.5);
  add(9,3, 5,7,17, 4.5);              // 前
  add(9,3,-5,7,-17, 3.5);             // 後ろ
  const g=new THREE.PMREMGenerator(renderer), t=g.fromScene(s,0.025).texture; g.dispose();
  s.traverse(o=>{ if(o.isMesh){ o.geometry.dispose(); o.material.dispose(); } });
  return t;
}

// 背景＝継ぎ目のない紙の背景（上が少し暗く、床が明るい）
export function studioBackdrop(){
  const c=document.createElement('canvas'); c.width=512; c.height=512; const g=c.getContext('2d');
  let gr=g.createLinearGradient(0,0,0,512); gr.addColorStop(0,'#d9d4ca'); gr.addColorStop(.55,'#ece8e0'); gr.addColorStop(1,'#e2ddd3'); g.fillStyle=gr; g.fillRect(0,0,512,512);
  gr=g.createRadialGradient(256,290,60,256,290,360); gr.addColorStop(0,'rgba(255,255,255,.55)'); gr.addColorStop(1,'rgba(255,255,255,0)'); g.fillStyle=gr; g.fillRect(0,0,512,512);
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t;
}

// 床の影＝車を真下から見た「床からの高さ」を1回だけ測り、低い所ほど濃く・高い所ほど広くぼかして重ねる。
// 毎コマの計算は無い。タイヤの接地が締まり、車体の下が自然に暗くなる
export function floorShadow(renderer, root, {W=7.5,L=12,z=0.15,strength=0.9}={}){
  const nx=160, nz=256, maxH=2.4;
  const rt=new THREE.WebGLRenderTarget(nx,nz), cam=new THREE.OrthographicCamera(-W/2,W/2,L/2,-L/2,0.01,20);
  cam.position.set(0,-1,z); cam.up.set(0,0,1); cam.lookAt(0,5,z); cam.updateMatrixWorld(true);
  const s=new THREE.Scene(), parent=root.parent; s.add(root);
  s.overrideMaterial=new THREE.ShaderMaterial({side:THREE.DoubleSide,
    vertexShader:'varying float h; void main(){ vec4 w=modelMatrix*vec4(position,1.); h=w.y; gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader:`varying float h; void main(){ gl_FragColor=vec4(vec3(clamp(h/${maxH.toFixed(1)},0.,1.)),1.); }`});
  const oc=renderer.getClearColor(new THREE.Color()), oa=renderer.getClearAlpha();
  renderer.setClearColor(0xffffff,1); renderer.setRenderTarget(rt); renderer.clear(); renderer.render(s,cam);
  const px=new Uint8Array(nx*nz*4); renderer.readRenderTargetPixels(rt,0,0,nx,nz,px);
  renderer.setRenderTarget(null); renderer.setClearColor(oc,oa); s.overrideMaterial.dispose(); rt.dispose(); if(parent) parent.add(root);

  const n=nx*nz, sum=new Float32Array(n), tmp=new Float32Array(n);
  const blur=(a,r)=>{ if(r<1) return;                                    // 箱ぼかし（縦横）
    const w=2*r+1;
    for(let y=0;y<nz;y++){ let v=0; const o=y*nx; for(let x=-r;x<nx;x++){ if(x+r<nx) v+=a[o+x+r]; if(x-r-1>=0) v-=a[o+x-r-1]; if(x>=0) tmp[o+x]=v/w; } }
    for(let x=0;x<nx;x++){ let v=0; for(let y=-r;y<nz;y++){ if(y+r<nz) v+=tmp[(y+r)*nx+x]; if(y-r-1>=0) v-=tmp[(y-r-1)*nx+x]; if(y>=0) a[y*nx+x]=v/w; } } };
  const LAYERS=[[0.05,1,.34],[0.16,2,.26],[0.75,4,.40],[1.25,7,.34],[2.3,16,.22]];   // 高さ・ぼかし・重み
  for(const [h,r,k] of LAYERS){ const a=new Float32Array(n), lim=h/maxH*255; for(let i=0;i<n;i++) a[i]=px[i*4]<=lim?1:0; blur(a,r); blur(a,r); blur(a,r); for(let i=0;i<n;i++) sum[i]+=a[i]*k; }
  const d=new Uint8Array(n*4); for(let i=0;i<n;i++){ d[i*4]=30; d[i*4+1]=26; d[i*4+2]=22; d[i*4+3]=Math.round(255*Math.min(1,sum[i]*strength)); }
  const t=new THREE.DataTexture(d,nx,nz); t.magFilter=t.minFilter=THREE.LinearFilter; t.colorSpace=THREE.SRGBColorSpace; t.needsUpdate=true;
  // カメラから見た左右・上下をそのまま床の座標へ戻す
  const right=new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld,0).multiplyScalar(W/2), up=new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld,1).multiplyScalar(L/2);
  const c=new THREE.Vector3(0,0.006,z), P=(a,b)=>c.clone().addScaledVector(right,a).addScaledVector(up,b);
  const geo=new THREE.BufferGeometry().setFromPoints([P(-1,-1),P(1,-1),P(1,1),P(-1,1)]);
  geo.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,1,1,0,1],2)); geo.setIndex([0,1,2,0,2,3]);
  const m=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map:t,transparent:true,depthWrite:false,side:THREE.DoubleSide,toneMapped:false})); m.renderOrder=-1; return m;
}

// 主光源＝車自身に落ちる影（庇・室内・タイヤハウス）を作る。影は車が動かないので1回だけ計算する
export function keyLight(renderer, scene, root){
  renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate=false;
  const l=new THREE.DirectionalLight(0xfff4e4,1.15); l.position.set(5,11,6); l.castShadow=true;
  l.shadow.mapSize.set(2048,2048); Object.assign(l.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:1,far:26}); l.shadow.bias=-0.0006; l.shadow.normalBias=0.03; l.shadow.radius=5;
  scene.add(l,l.target);
  root.traverse(o=>{ if(o.isMesh){ const clear=o.material.transparent; o.castShadow=!clear; o.receiveShadow=!clear; } });
  renderer.shadowMap.needsUpdate=true; return l;
}

// 視点＝車のまわりを回り込んで移る（まっすぐ突っ切らない）。指やマウスで触ったら即やめる
export function viewMover(cam, controls, dom){
  const still=matchMedia('(prefers-reduced-motion: reduce)'); let tw=null;
  const stop=()=>{ tw=null; }; dom.addEventListener('pointerdown',stop); dom.addEventListener('wheel',stop,{passive:true});
  const put=(a,e,d)=>{ const t=controls.target; cam.position.set(t.x+d*Math.cos(e)*Math.sin(a), t.y+d*Math.sin(e), t.z+d*Math.cos(e)*Math.cos(a)); };
  return {
    go(azDeg,elDeg,d,now){
      const a1=azDeg*Math.PI/180, e1=elDeg*Math.PI/180;
      if(now||still.matches){ tw=null; put(a1,e1,d); controls.update(); return; }
      const v=cam.position.clone().sub(controls.target), d0=v.length(), e0=Math.asin(v.y/d0), a0=Math.atan2(v.x,v.z);
      let da=(a1-a0)%(2*Math.PI); if(da>Math.PI) da-=2*Math.PI; if(da<-Math.PI) da+=2*Math.PI;
      tw={a0,da,e0,de:e1-e0,d0,dd:d-d0,t0:performance.now()};
    },
    step(){ if(!tw) return; const k=Math.min(1,(performance.now()-tw.t0)/900), s=k<.5?4*k*k*k:1-Math.pow(-2*k+2,3)/2;
      put(tw.a0+tw.da*s, tw.e0+tw.de*s, tw.d0+tw.dd*s); if(k===1) tw=null; }
  };
}

// 材質の追い込み（塗る画面だけ＝走る動画の見た目は変えない）。
// 塗装＝下地のてかりを抑え、表面のクリア層だけで映り込ませる（赤や紺が白く濁らない）。ガラス＝白い膜をやめて透かす
export function studioMaterials(M){
  for(const m of M.paint){ m.specularIntensity=0.25; m.clearcoatRoughness=0.03; }
  M.glass.color.set(0x2c3833); M.glass.opacity=0.14; M.glass.envMapIntensity=1.6;
}
