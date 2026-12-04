import * as T from 'three';
import {seatPart} from './model.mjs';

const tau=Math.PI*2;
const up=new T.Vector3(0,1,0);
const wrap=(index,length)=>((index%length)+length)%length;
function center(points) {
  return points.reduce((sum,p)=>sum.add(p),new T.Vector3()).multiplyScalar(1/points.length);
}
function worldFrames(model,row) {
  return row.stitches.map(frame=>model.group.localToWorld(frame.p.clone()));
}
export function openingStart(model,opening,slot,total,skip,angle=0) {
  if (total===1) return 1;
  const points=worldFrames(model,opening);
  const middle=center(points);
  let best=0;
  const yaw=T.MathUtils.degToRad(angle);
  const score=p=>((p.x-middle.x)*Math.cos(yaw)+(p.z-middle.z)*Math.sin(yaw))*(slot===0 ? 1 : -1);
  for(let i=1;i<points.length;i++) {
    if(score(points[i])>score(points[best])) best=i;
  }
  return wrap(best+Math.ceil(skip/2),points.length)+1;
}

export function openingMap(sources, chainCount) {
  const mapped=[];
  sources.forEach((source,slot)=>{
    for(let i=0;i<source.count-source.skip;i++) {
      mapped.push({slot,stitch:wrap(source.first-1+i,source.count)+1});
    }
    if(chainCount) for(let i=1;i<=chainCount;i++) mapped.push({chain:i,slot});
  });
  return mapped;
}

function applyWarp(model, warp) {
  const position=new T.Vector3();
  model.group.traverse(node=>{
    if(!node.geometry) return;
    const geometry=node.geometry;
    const points=geometry.attributes.position;
    for(let i=0;i<points.count;i++) {
      position.fromBufferAttribute(points,i);
      warp(position);
      points.setXYZ(i,position.x,position.y,position.z);
    }
    points.needsUpdate=true;
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  });
  for(const row of model.frames) for(const frame of row.stitches) warp(frame.p);
  for(const thread of model.group.userData.threads) for(const p of thread) warp(p);
}

export function placeEyePair(joints,point) {
  const inward=[new T.Vector3(1,0,0),new T.Vector3(-1,0,0)];
  joints.forEach((joint,i)=>{
    const points=worldFrames(joint.child,joint.opening);
    const selected=points[joint.eye-1];
    const direction=selected.clone().sub(center(points)).setY(0).normalize();
    if(direction.lengthSq()>.01) {
      const yaw=Math.atan2(new T.Vector3().crossVectors(direction,inward[i]).y,direction.dot(inward[i]));
      joint.child.group.rotateOnWorldAxis(up,yaw);
    }
    const eye=joint.child.group.localToWorld(joint.opening.stitches[joint.eye-1].p.clone());
    const desired=point.clone().addScaledVector(inward[i],-.26*joint.child.group.userData.thickness);
    joint.child.group.position.add(desired.sub(eye));
    joint.child.group.updateWorldMatrix(true,false);
  });
  return joints.map(joint=>joint.child.group.localToWorld(joint.opening.stitches[joint.eye-1].p.clone()));
}

export function eyeJoinYarn(joints) {
  const [a,b]=joints.map(joint=>joint.child.group.localToWorld(joint.opening.stitches[joint.eye-1].p.clone()));
  const middle=a.clone().lerp(b,.5);
  const thickness=joints[0].child.group.userData.thickness*.8;
  const wide=new T.Vector3(.85*thickness,0,0);
  const curve=new T.CatmullRomCurve3([a.clone().sub(wide),a, middle.clone().addScaledVector(up,thickness*1.1),
    b.clone().add(new T.Vector3(0,thickness*.7,thickness*.68)),b,b.clone().add(wide)]);
  const color=joints[0].child.group.userData.color;
  const group=new T.Group();
  Object.assign(group.userData,{color,thickness,threads:[curve.getPoints(20)]});
  group.add(new T.Mesh(new T.TubeGeometry(curve,24,thickness,10,false),
    new T.MeshStandardMaterial({color,roughness:.95})));
  return group;
}

export function continueRound(target,rim,joints,chainCount) {
  const targets=worldFrames(target,rim);
  const targetCenter=center(targets);
  const paired=joints.length===2 && joints.every(joint=>joint.eye);
  const side=rim.side==='bottom' ? -1 : 1;
  if(paired) placeEyePair(joints,targetCenter.clone().addScaledVector(up,side*target.rowPitch*.46));
  const loops=joints.map(joint=>{
    if(!paired && joint.angle) joint.child.group.rotateOnWorldAxis(up,T.MathUtils.degToRad(joint.angle));
    return worldFrames(joint.child,joint.opening);
  });
  const extents=loops.map(points=>{
    const xs=points.map(p=>p.x);
    return Math.max(...xs)-Math.min(...xs);
  });
  const gap=chainCount*target.pitch*.84;
  const width=extents.reduce((a,b)=>a+b,0)+gap*(joints.length-1);
  let edge=targetCenter.x-width/2;
  const sourcePoints=[];
  joints.forEach((joint,slot)=>{
    const desired=targetCenter.clone();
    desired.x=edge+extents[slot]/2;
    desired.y+=side*target.rowPitch*.74;
    if(!paired) joint.child.group.position.add(desired.sub(center(loops[slot])));
    joint.child.group.updateWorldMatrix(true,false);
    sourcePoints.push(worldFrames(joint.child,joint.opening));
    edge+=extents[slot]+gap;
  });
  const mapping=openingMap(joints,chainCount);
  const destination=mapping.map(entry=>{
    if(entry.stitch) return sourcePoints[entry.slot][entry.stitch-1].clone();
    const joint=joints[entry.slot];
    const nextSlot=(entry.slot+1)%joints.length;
    const last=wrap(joint.first-1+joint.count-joint.skip-1,joint.count);
    return sourcePoints[entry.slot][last].clone().lerp(sourcePoints[nextSlot][joints[nextSlot].first-1],entry.chain/(chainCount+1));
  });
  const base=center(targets);
  destination.forEach(point=>{point.y=base.y;});
  const originals=targets.map(point=>target.group.worldToLocal(point));
  const next=destination.map(point=>target.group.worldToLocal(point));
  const localCenter=center(originals);
  const depth=target.rowPitch*(paired ? 2.7 : 4.5);
  const length=originals.length;
  const angles=originals.map(point=>Math.atan2(point.x-localCenter.x,point.z-localCenter.z));
  const columns=angles.map((angle,i)=>({angle:wrap(angle,tau),delta:next[i].clone().sub(originals[i])}))
    .sort((a,b)=>a.angle-b.angle);
  const band=target.group.userData.thickness;
  applyWarp(target,point=>{
    const distance=Math.abs(point.y-localCenter.y);
    if(distance>=depth) return;
    const relative=point.clone().sub(localCenter);
    if(relative.x*relative.x+relative.z*relative.z<band*band*.25) return;
    const angle=wrap(Math.atan2(relative.x,relative.z),tau);
    let above=columns.findIndex(column=>column.angle>=angle);
    if(above<0) above=0;
    const below=wrap(above-1,length);
    const span=wrap(columns[above].angle-columns[below].angle,tau);
    const position=span ? wrap(angle-columns[below].angle,tau)/span : 0;
    const strength=1-distance/depth;
    const weight=strength*strength*(3-2*strength);
    point.addScaledVector(columns[below].delta,weight*(1-position))
      .addScaledVector(columns[above].delta,weight*position);
  });
  return mapping;
}

export function sewRange(child,target,row,start,end,angle,anchor) {
  target.group.updateWorldMatrix(true,false);
  if(angle) child.group.rotateOnWorldAxis(up,T.MathUtils.degToRad(angle));
  const targetRow=target.frames.find(entry=>entry.number===row);
  const total=targetRow.stitches.length;
  const normal=anchor.normal.clone().transformDirection(target.group.matrixWorld);
  const crown=target.layout==='mr' && normal.y>.55 &&
    target.frames.at(-1)===targetRow && total<=10 && child.layout!=='rows';
  let positions;
  let edge;
  const seatingDepth=crown ? Math.min(child.pitch*.48,target.rowPitch*.32) : 0;
  if (crown) {
    // Seat the base of the upper piece across the crown as a ring.
    positions=worldFrames(target,targetRow);
    const rim=child.frames[0];
    const contact=center(positions);
    const base=center(worldFrames(child,rim));
    child.group.position.add(contact.sub(base).addScaledVector(up,target.group.userData.thickness*.48-seatingDepth));
    edge=rim.stitches;
  } else {
    seatPart(child,target,anchor);
    const count=wrap(end-start,total)+1;
    positions=Array.from({length:count},(_,i)=>{
      const frame=targetRow.stitches[wrap(start-1+i,total)];
      return target.group.localToWorld(frame.p.clone());
    });
    edge=child.frames.flatMap(entry=>entry.stitches);
  }
  if(positions.length===1) return;
  const samples=edge.map(frame=>({
    point:frame.p.clone(),world:child.group.localToWorld(frame.p.clone())
  }));
  const direction=crown ? up : normal;
  const depth=Math.min(...samples.map(item=>item.world.dot(direction)));
  const band=samples.filter(item=>item.world.dot(direction)-depth<=child.rowPitch*.72);
  const constraints=[];
  for (const point of positions) {
    const closest=band.reduce((a,b)=>b.world.distanceToSquared(point)<a.world.distanceToSquared(point)? b : a);
    const targetPoint=point.clone().addScaledVector(direction,target.group.userData.thickness*.58-seatingDepth);
    const delta=child.group.worldToLocal(targetPoint).sub(closest.point);
    if(delta.length()>child.pitch*1.2) delta.setLength(child.pitch*1.2);
    constraints.push({point:closest.point,delta});
  }
  const radius=child.rowPitch*1.35;
  applyWarp(child,point=>{
    const shift=new T.Vector3();
    let total=0, maximum=0;
    for(const constraint of constraints) {
      const weight=Math.max(0,1-point.distanceTo(constraint.point)/radius)**2;
      shift.addScaledVector(constraint.delta,weight);
      total+=weight;
      maximum=Math.max(maximum,weight);
    }
    if(total) point.addScaledVector(shift,maximum/total);
  });
}

// Map the existing yarn of one whole row to the contour of the other.
export function joinRows(child,sourceRow,target,targetRow,rimSide) {
  const source=child.frames.find(row=>row.number===sourceRow);
  const destination=target.frames.find(row=>row.number===targetRow);
  if(!source?.stitches.length || !destination?.stitches.length) return false;
  const sourceFlat=child.layout==='rows';
  const targetFlat=target.layout==='rows';
  const sourceFirst=child.frames[0]===source;
  const sourceLast=child.frames.at(-1)===source;
  const direction=rimSide==='top' || (!rimSide && sourceLast&&!sourceFirst) ? -1 : 1;
  const targetPoints=worldFrames(target,destination);
  const targetCenter=center(targetPoints);
  const sourceCenter=center(worldFrames(child,source));
  const clearance=(child.group.userData.thickness+target.group.userData.thickness)*.16;
  child.group.position.add(targetCenter.clone().sub(sourceCenter).addScaledVector(up,direction*clearance));
  child.group.updateWorldMatrix(true,false);
  const sourcePoints=worldFrames(child,source);
  const count=sourcePoints.length, size=targetPoints.length;
  function targetAt(phase) {
    const index=targetFlat ? T.MathUtils.clamp(phase,0,1)*(size-1) : wrap(phase,1)*size;
    const base=Math.floor(index);
    return targetPoints[base].clone().lerp(targetPoints[(base+1)%size],index-base);
  }
  let phase=0;
  let reversed=false;
  if(!sourceFlat&&!targetFlat && count>1 && size>1) {
    let best=Infinity;
    const shiftedCenter=center(sourcePoints);
    for(let offset=0;offset<size;offset++) for(const reverse of [false,true]) {
      let score=0;
      for(let i=0;i<count;i++) {
        const a=sourcePoints[i].clone().sub(shiftedCenter).setY(0).normalize();
        const b=targetAt(offset/size+(reverse?-i:i)/count).sub(targetCenter).setY(0).normalize();
        score+=a.distanceToSquared(b);
      }
      if(score<best) {best=score;phase=offset/size;reversed=reverse;}
    }
  } else if(sourceFlat && targetFlat && count>1 && size>1) {
    reversed=sourcePoints[0].distanceToSquared(targetPoints[0])>
      sourcePoints[0].distanceToSquared(targetPoints.at(-1));
  }
  const localCenter=center(source.stitches.map(frame=>frame.p));
  const intoLocal=child.group.matrixWorld.clone().invert();
  const columns=source.stitches.map((frame,i)=>{
    const relative=frame.p.clone().sub(localCenter);
    let progress=sourceFlat || targetFlat ? i/Math.max(1,count-1) : i/count;
    if(reversed) progress=1-progress;
    if(!sourceFlat&&targetFlat) progress=(1-Math.cos(tau*i/count))*.5;
    const destinationPoint=targetAt(phase+progress);
    if(!sourceFlat&&targetFlat) destinationPoint.z+=Math.sin(tau*i/count)*clearance;
    if(sourceFlat&&targetFlat && size>1 && count>1) {
      const step=targetPoints[1].clone().sub(targetPoints[0]);
      destinationPoint.addScaledVector(step,(progress-.5)*.6);
    }
    const delta=destinationPoint.addScaledVector(up,clearance*direction).applyMatrix4(intoLocal).sub(frame.p);
    return {key:sourceFlat ? frame.p.x : wrap(Math.atan2(relative.x,relative.z),tau),delta};
  }).sort((a,b)=>a.key-b.key);
  const stretch=Math.max(...columns.map(column=>column.delta.length()));
  const depth=Math.max(child.rowPitch*3.2,Math.min(child.rowPitch*6,stretch*1.5));
  applyWarp(child,point=>{
    const distance=Math.abs(point.y-localCenter.y);
    if(distance>=depth) return;
    const relative=point.clone().sub(localCenter);
    const key=sourceFlat ? point.x : wrap(Math.atan2(relative.x,relative.z),tau);
    let above=columns.findIndex(column=>column.key>=key);
    const cyclic=!sourceFlat && columns.length>1;
    if(above<0) above=cyclic ? 0 : columns.length-1;
    const below=cyclic ? wrap(above-1,columns.length) : Math.max(0,above-1);
    const span=cyclic ? wrap(columns[above].key-columns[below].key,tau) : columns[above].key-columns[below].key;
    const fraction=span ? (cyclic ? wrap(key-columns[below].key,tau)/span :
      T.MathUtils.clamp((key-columns[below].key)/span,0,1)) : 0;
    const strength=1-distance/depth;
    const weight=strength*strength*(3-2*strength);
    point.addScaledVector(columns[below].delta,weight*(1-fraction))
      .addScaledVector(columns[above].delta,weight*fraction);
  });
  return true;
}

export function sideSeam(child,sourceRow,target,targetRow,centerStitch) {
  const source=child.openings?.find(rim=>rim.number===sourceRow);
  const destination=target.frames.find(row=>row.number===targetRow);
  const count=source?.stitches.length ?? 0;
  if(!source || count<2) return {error:'בחלק שבחרת צריך להיות פתח עם לפחות שתי עיניים.'};
  const width=Math.ceil(count/2);
  const total=destination?.stitches.length ?? 0;
  if(!Number.isSafeInteger(centerStitch) || centerStitch<1 || centerStitch>total || total<width || target.layout!=='rows' && total===width)
    return {error:'בשורת הגוף אין מספיק עיניים בצד אחד לחיבור הזה.'};
  let first=centerStitch-1-Math.floor((width-1)/2);
  if(target.layout==='rows') first=T.MathUtils.clamp(first,0,total-width);
  const indices=Array.from({length:width},(_,i)=>wrap(first+i,total));
  return {source,destination,indices,start:indices[0]+1,end:indices.at(-1)+1};
}

export function joinSide(child,sourceRow,target,targetRow,centerStitch) {
  const seam=sideSeam(child,sourceRow,target,targetRow,centerStitch);
  if(seam.error) return false;
  const {source,destination,indices}=seam;
  target.group.updateWorldMatrix(true,false);
  child.group.updateWorldMatrix(true,false);
  const targetPoints=indices.map(i=>target.group.localToWorld(destination.stitches[i].p.clone()));
  const targetCenter=center(targetPoints);
  const normals=indices.map(i=>destination.stitches[i].normal.clone().transformDirection(target.group.matrixWorld).setY(0));
  const outward=center(normals);
  if(outward.lengthSq()<.02) {
    outward.copy(targetCenter).sub(center(worldFrames(target,destination))).setY(0);
  }
  if(outward.lengthSq()<.02) outward.copy(normals[Math.floor(normals.length/2)]);
  if(outward.lengthSq()<.02) outward.set(0,0,1).transformDirection(target.group.matrixWorld).setY(0);
  if(outward.lengthSq()<.02) outward.set(0,0,1);
  outward.normalize();
  const along=targetPoints.at(-1).clone().sub(targetPoints[0]);
  if(along.lengthSq()<.001) along.crossVectors(up,outward);
  along.normalize();
  const sourceCenter=center(source.stitches.map(frame=>frame.p));
  const neighbor=source.side==='bottom' ? child.frames[1] : child.frames.at(-2);
  const axis=center(worldFrames(child,neighbor ?? source)).sub(center(worldFrames(child,source))).normalize();
  if(axis.lengthSq()<.001) axis.copy(up).negate();
  const hang=outward.clone().addScaledVector(up,-.24).normalize();
  child.group.quaternion.premultiply(new T.Quaternion().setFromUnitVectors(axis,hang));
  child.group.updateWorldMatrix(true,false);
  const lift=(child.group.userData.thickness+target.group.userData.thickness)*.21;
  child.group.position.add(targetCenter.clone().addScaledVector(outward,lift).sub(center(worldFrames(child,source))));
  child.group.updateWorldMatrix(true,false);
  const points=worldFrames(child,source);
  const count=points.length;
  let first=0,best=Infinity;
  for(let phase=0;phase<count;phase++) {
    let score=0;
    for(let i=0;i<indices.length;i++) {
      const a=points[wrap(phase+i,count)];
      const b=points[wrap(phase+count-1-i,count)];
      const midpoint=a.clone().lerp(b,.5);
      score+=Math.abs(midpoint.clone().sub(targetPoints[i]).dot(along))**2;
    }
    if(score<best) {best=score;first=phase;}
  }
  const separation=child.group.userData.thickness*.18;
  const columns=[];
  for(let i=0;i<indices.length;i++) {
    const opposite=count-1-i;
    const layers=i===opposite ? [[i,0]] : [[i,1],[opposite,-1]];
    for(const [position,sign] of layers) {
      const frame=source.stitches[wrap(first+position,count)];
      const targetPoint=targetPoints[i].clone().addScaledVector(outward,lift).addScaledVector(up,sign*separation);
      const relative=frame.p.clone().sub(sourceCenter);
      columns.push({
        key:wrap(Math.atan2(relative.x,relative.z),tau),
        delta:child.group.worldToLocal(targetPoint).sub(frame.p)
      });
    }
  }
  columns.sort((a,b)=>a.key-b.key);
  const depth=child.rowPitch*3;
  applyWarp(child,point=>{
    const relative=point.clone().sub(sourceCenter);
    const strength=1-Math.abs(relative.y)/depth;
    if(strength<=0) return;
    const key=wrap(Math.atan2(relative.x,relative.z),tau);
    let above=columns.findIndex(column=>column.key>=key);
    if(above<0) above=0;
    const below=wrap(above-1,count);
    const span=wrap(columns[above].key-columns[below].key,tau);
    const fraction=span ? wrap(key-columns[below].key,tau)/span : 0;
    const weight=strength*strength*(3-2*strength);
    point.addScaledVector(columns[below].delta,weight*(1-fraction))
      .addScaledVector(columns[above].delta,weight*fraction);
  });
  return true;
}

// Bend the fabric along a circular arc while keeping every point of the attachment row fixed.
export function poseAttachedPart(model, rowNumber, pose, target) {
  const seam=model.frames.find(row=>row.number===rowNumber);
  if(!seam || model.frames.length<2) return false;
  const lift=T.MathUtils.degToRad(T.MathUtils.clamp(Number(pose?.lift)||0,-95,95));
  const forward=T.MathUtils.degToRad(T.MathUtils.clamp(Number(pose?.forward)||0,-95,95));
  if(!lift && !forward) return true;
  model.group.updateWorldMatrix(true,false);
  target.group.updateWorldMatrix(true,false);
  const inverse=model.group.matrixWorld.clone().invert();
  const points=seam.stitches.map(frame=>frame.p);
  const pivot=center(points);
  const far=model.frames.reduce((best,row)=>{
    const edge=center(row.stitches.map(frame=>frame.p));
    return edge.distanceToSquared(pivot)>best.distanceToSquared(pivot) ? edge : best;
  },pivot.clone());
  const length=far.distanceTo(pivot);
  if(length<model.group.userData.thickness*2) return false;
  const axis=far.sub(pivot).normalize();
  const forwardAxis=new T.Vector3(0,0,1).transformDirection(target.group.matrixWorld).transformDirection(inverse);
  forwardAxis.addScaledVector(axis,-forwardAxis.dot(axis));
  if(forwardAxis.lengthSq()<.05) forwardAxis.set(1,0,0).transformDirection(inverse).addScaledVector(axis,
    -new T.Vector3(1,0,0).transformDirection(inverse).dot(axis));
  forwardAxis.normalize();
  const rise=up.clone().transformDirection(inverse);
  rise.addScaledVector(axis,-rise.dot(axis)).addScaledVector(forwardAxis,-rise.dot(forwardAxis));
  if(rise.lengthSq()<.05) rise.copy(forwardAxis);
  rise.normalize();
  const bend=rise.multiplyScalar(lift).addScaledVector(forwardAxis,forward);
  const angle=Math.min(bend.length(),Math.PI*.58);
  if(angle<.00001) return true;
  bend.normalize();
  const rotationAxis=axis.clone().cross(bend).normalize();
  if(rotationAxis.lengthSq()<.01) return false;
  const fixed=Math.max(0,...points.map(point=>point.clone().sub(pivot).dot(axis)))+model.group.userData.thickness;
  const arcLength=Math.min(model.rowPitch*3.6,(length-fixed)*.55);
  if(arcLength<=0) return false;
  const curvatureRadius=arcLength/angle;
  const perpendicular=new T.Vector3();
  const offset=new T.Vector3();
  const hinge=pivot.clone().addScaledVector(axis,fixed);
  applyWarp(model,point=>{
    offset.copy(point).sub(hinge);
    const distance=offset.dot(axis);
    if(distance<=0) return;
    const direction=Math.min(distance/arcLength,1)*angle;
    perpendicular.copy(offset).addScaledVector(axis,-distance).applyAxisAngle(rotationAxis,direction);
    point.copy(hinge).addScaledVector(axis,curvatureRadius*Math.sin(direction))
      .addScaledVector(bend,curvatureRadius*(1-Math.cos(direction))).add(perpendicular);
    if(distance>arcLength) {
      const remaining=distance-arcLength;
      point.addScaledVector(axis,remaining*Math.cos(direction)).addScaledVector(bend,remaining*Math.sin(direction));
    }
  });
  return true;
}
