import { BufferAttribute, CanvasTexture, SRGBColorSpace } from 'three'
import type { BufferGeometry } from 'three'
import type { Point } from './rig'

export type ImageBounds = [number, number, number, number] // normalized subject bounds: left, right, top, bottom
export interface TextureBakeOptions {
  size: number
  sharpness: number
  frontBounds: ImageBounds
  backBounds: ImageBounds
  frontFlip?: boolean
  scale: number
  offsetX: number
  offsetY: number
}
export interface TextureBakeResult { geometry: BufferGeometry; texture: CanvasTexture; atlas: HTMLCanvasElement; triangles: number }
const CELLS = [[0,0],[1,0],[2,0],[0,1],[1,1],[2,1]] as const
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(v,b))

function sharpen(ctx: CanvasRenderingContext2D, size: number, amount: number) {
  if (amount <= 0) return
  const image = ctx.getImageData(0,0,size,size), d = image.data, blurred = new Uint8ClampedArray(d.length)
  const radius = Math.max(1, Math.round(size / 1400)), window = radius * 2 + 1
  // A separable box blur approximates the source studio's unsharp-mask pass.
  const temp = new Uint8ClampedArray(d.length)
  for (let y=0;y<size;y++) for(let x=0;x<size;x++) for(let c=0;c<3;c++) {
    let sum=0
    for(let k=-radius;k<=radius;k++) sum+=d[(y*size+clamp(x+k,0,size-1))*4+c]
    temp[(y*size+x)*4+c]=sum/window
  }
  for (let y=0;y<size;y++) for(let x=0;x<size;x++) for(let c=0;c<3;c++) {
    let sum=0
    for(let k=-radius;k<=radius;k++) sum+=temp[(clamp(y+k,0,size-1)*size+x)*4+c]
    blurred[(y*size+x)*4+c]=sum/window
  }
  for(let i=0;i<d.length;i+=4) for(let c=0;c<3;c++) d[i+c]=clamp(d[i+c]+amount*(d[i+c]-blurred[i+c]),0,255)
  ctx.putImageData(image,0,0)
}
function colourFromBorder(image: CanvasImageSource, width: number, height: number) {
  const c=document.createElement('canvas');c.width=32;c.height=32
  const x=c.getContext('2d',{willReadFrequently:true})!;x.drawImage(image,0,0,width,height,0,0,32,32)
  const data=x.getImageData(0,0,32,32).data;let r=0,g=0,b=0,n=0
  for(let i=0;i<32;i++)for(const j of [0,1,30,31]){const k=(j*32+i)*4;r+=data[k];g+=data[k+1];b+=data[k+2];n++}
  return `rgb(${Math.round(r/n)},${Math.round(g/n)},${Math.round(b/n)})`
}
function layer(image: HTMLImageElement, size: number, sharpness: number) {
  const c=document.createElement('canvas');c.width=c.height=size
  const x=c.getContext('2d',{willReadFrequently:true})!
  x.imageSmoothingEnabled=true;x.imageSmoothingQuality='high'
  x.fillStyle=colourFromBorder(image,image.width,image.height);x.fillRect(0,0,size,size)
  // Keep the original photo intact in the atlas. UVs are auto-aligned to the
  // detected subject rectangle; no source pixels are cropped out.
  x.drawImage(image,0,0,size,size)
  sharpen(x,size,sharpness)
  return c
}
function faceNormal(p: BufferAttribute, i: number) {
  const ax=p.getX(i),ay=p.getY(i),az=p.getZ(i)
  const ux=p.getX(i+1)-ax,uy=p.getY(i+1)-ay,uz=p.getZ(i+1)-az
  const vx=p.getX(i+2)-ax,vy=p.getY(i+2)-ay,vz=p.getZ(i+2)-az
  const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx,L=Math.hypot(x,y,z)||1
  return [x/L,y/L,z/L] as Point
}
/** UVs and a photo atlas are generated together. Faces are split only at projection seams. */
export function bakeProjection(source: BufferGeometry, front: HTMLImageElement, back: HTMLImageElement | undefined,
  options: TextureBakeOptions): TextureBakeResult {
  const size=options.size, frontLayer=layer(front,size,options.sharpness)
  const backLayer=back?layer(back,size,options.sharpness):frontLayer
  const atlas=document.createElement('canvas');atlas.width=size*3;atlas.height=size*2
  const ctx=atlas.getContext('2d',{willReadFrequently:true})!
  ctx.drawImage(frontLayer,0,0);ctx.drawImage(backLayer,size,0)
  const geometry=source.index?source.toNonIndexed():source.clone(), position=geometry.getAttribute('position') as BufferAttribute
  if(position.count%3) throw new Error('Texture projection needs triangle geometry.')
  geometry.computeBoundingBox();const bounds=geometry.boundingBox!
  const min=[bounds.min.x,bounds.min.y,bounds.min.z], span=[bounds.max.x-bounds.min.x||1,bounds.max.y-bounds.min.y||1,bounds.max.z-bounds.min.z||1]
  const largest=Math.max(...span),triangles=position.count/3,uv=new Float32Array(position.count*2),views=new Uint8Array(triangles)
  const uvPoints=(view:number,i:number)=>{
    const x=(position.getX(i)-min[0])/span[0],y=(position.getY(i)-min[1])/span[1]
    const front=options.frontBounds,back=options.backBounds
    const imageY=(bounds:ImageBounds)=>1-(bounds[2]+(1-y)*(bounds[3]-bounds[2]))
    if(view===0)return [adjust(front[0]+(options.frontFlip?1-x:x)*(front[1]-front[0]),options.offsetX),adjust(imageY(front),options.offsetY)]
    if(view===1)return [adjust(back[0]+(options.frontFlip?x:1-x)*(back[1]-back[0]),options.offsetX),adjust(imageY(back),options.offsetY)]
    if(view===2)return [adjust((position.getZ(i)-min[2])/largest,options.offsetX),adjust((position.getY(i)-min[1])/largest,options.offsetY)]
    if(view===3)return [adjust((bounds.max.z-position.getZ(i))/largest,options.offsetX),adjust((position.getY(i)-min[1])/largest,options.offsetY)]
    if(view===4)return [adjust(x,options.offsetX),adjust((bounds.max.z-position.getZ(i))/largest,options.offsetY)]
    return [adjust(x,options.offsetX),adjust((position.getZ(i)-min[2])/largest,options.offsetY)]
  }
  const frontSign=options.frontFlip?-1:1
  const adjust=(value:number,offset:number)=>clamp((value-.5)/Math.max(.01,options.scale)+.5+offset,.002,.998)
  for(let t=0;t<triangles;t++){
    const i=t*3,n=faceNormal(position,i),nz=n[2]*frontSign
    const view=Math.abs(nz)>=.5?(nz>=0?0:1):Math.abs(n[0])>=Math.abs(n[1])?(n[0]>=0?2:3):(n[1]>=0?4:5)
    views[t]=view;const [col,row]=CELLS[view]
    for(let v=0;v<3;v++){
      const point=uvPoints(view,i+v)
      uv[(i+v)*2]=(col+point[0])/3
      uv[(i+v)*2+1]=1-(row+1-point[1])/2
    }
  }
  geometry.setAttribute('uv',new BufferAttribute(uv,2))
  fillSideTiles(ctx,size,position,uv,views,min,span,frontLayer,backLayer,frontSign,options.frontBounds,options.backBounds,options.frontFlip ?? false,options.scale,options.offsetX,options.offsetY)
  const texture=new CanvasTexture(atlas);texture.colorSpace=SRGBColorSpace;texture.flipY=true;texture.anisotropy=8;texture.needsUpdate=true
  return {geometry,texture,atlas,triangles}
}
function fillSideTiles(ctx:CanvasRenderingContext2D,S:number,p:BufferAttribute,uv:Float32Array,views:Uint8Array,
  min:number[],span:number[],front:HTMLCanvasElement,back:HTMLCanvasElement,frontSign:number,frontBounds:ImageBounds,backBounds:ImageBounds,flip:boolean,scale:number,offsetX:number,offsetY:number) {
  const fd=front.getContext('2d',{willReadFrequently:true})!.getImageData(0,0,S,S).data
  const bd=back.getContext('2d',{willReadFrequently:true})!.getImageData(0,0,S,S).data
  const depth=span[2]/2||1,centerZ=min[2]+span[2]/2
  for(let view=2;view<6;view++){
    const [col,row]=CELLS[view],image=new ImageData(S,S),out=image.data,covered=new Uint8Array(S*S)
    image.data.fill(255)
    for(let t=0;t<views.length;t++){
      if(views[t]!==view)continue
      const q=t*3,X:number[]=[],Y:number[]=[]
      for(let v=0;v<3;v++){const k=(q+v)*2;X.push(uv[k]*3*S-col*S);Y.push((1-uv[k+1])*2*S-row*S)}
      const den=(Y[1]-Y[2])*(X[0]-X[2])+(X[2]-X[1])*(Y[0]-Y[2]);if(Math.abs(den)<1e-9)continue
      const x0=clamp(Math.floor(Math.min(...X)),0,S-1),x1=clamp(Math.ceil(Math.max(...X)),0,S-1)
      const y0=clamp(Math.floor(Math.min(...Y)),0,S-1),y1=clamp(Math.ceil(Math.max(...Y)),0,S-1)
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
        const px=x+.5,py=y+.5,l0=((Y[1]-Y[2])*(px-X[2])+(X[2]-X[1])*(py-Y[2]))/den
        const l1=((Y[2]-Y[0])*(px-X[2])+(X[0]-X[2])*(py-Y[2]))/den,l2=1-l0-l1
        if(l0<-.02||l1<-.02||l2<-.02)continue
        const k=q*3,xx=l0*p.getX(k)+l1*p.getX(k+1)+l2*p.getX(k+2)
        const yy=l0*p.getY(k)+l1*p.getY(k+1)+l2*p.getY(k+2),zz=l0*p.getZ(k)+l1*p.getZ(k+1)+l2*p.getZ(k+2)
        const u=clamp((xx-min[0])/span[0],0,1),v=clamp((yy-min[1])/span[1],0,1)
        const aligned=(value:number,offset:number)=>clamp((value-.5)/Math.max(.01,scale)+.5+offset,0,1)
        const fu=aligned(frontBounds[0]+(flip?1-u:u)*(frontBounds[1]-frontBounds[0]),offsetX)
        const bu=aligned(backBounds[0]+(flip?u:1-u)*(backBounds[1]-backBounds[0]),offsetX)
        const fv=aligned(frontBounds[2]+(1-v)*(frontBounds[3]-frontBounds[2]),offsetY),bv=aligned(backBounds[2]+(1-v)*(backBounds[3]-backBounds[2]),offsetY)
        const fx=clamp(Math.floor(fu*S),0,S-1),fy=clamp(Math.floor(fv*S),0,S-1)
        const bx=clamp(Math.floor(bu*S),0,S-1),by=clamp(Math.floor(bv*S),0,S-1),bi=(fy*S+fx)*4,bb=(by*S+bx)*4
        const normal=faceNormal(p,k)[2]*frontSign,frontWeight=clamp(.5+.65*normal+.4*(zz-centerZ)/depth,0,1),o=(y*S+x)*4
        for(let c=0;c<3;c++)out[o+c]=bd[bb+c]+(fd[bi+c]-bd[bb+c])*frontWeight
        out[o+3]=255;covered[y*S+x]=1
      }
    }
    // Dilate a few pixels beyond triangle edges to avoid filtering seams.
    for(let pass=0;pass<3;pass++){
      const next=covered.slice()
      for(let y=0;y<S;y++)for(let x=0;x<S;x++){
        const i=y*S+x;if(covered[i])continue
        const neighbor=x>0&&covered[i-1]?i-1:x<S-1&&covered[i+1]?i+1:y>0&&covered[i-S]?i-S:y<S-1&&covered[i+S]?i+S:-1
        if(neighbor>=0){for(let c=0;c<4;c++)out[i*4+c]=out[neighbor*4+c];next[i]=1}
      }
      covered.set(next)
    }
    ctx.putImageData(image,col*S,row*S)
  }
}
