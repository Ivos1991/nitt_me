import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {capitalizePattern,formatPatternCounts,nextPatternRow,parsePattern} from './pattern.mjs';
import {continueRound, openingStart, sewRange, joinRows, sideSeam, joinSide, poseAttachedPart, placeEyePair, eyeJoinYarn} from './assembly.mjs';
import {buildPart, anchorAt, nearestStitch, stitchRange} from './model.mjs';

const el = id => document.getElementById(id);
const key = 'lulaha.projects.v1';
const id = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const newPart = (name, color = '#a270b8', pattern = '') => ({
  id:id(), name, mode:'mr', yarn:5, hook:4, color, stitch:'X', pattern, connection:null
});
const ball = `R1: 6 sc in MR (6)
R2: 6 inc (12)
R3: (sc, inc) x 6 (18)
R4: (2 sc, inc) x 6 (24)
R5: (3 sc, inc) x 6 (30)
R6: (4 sc, inc) x 6 (36)
R7: (5 sc, inc) x 6 (42)
R8–11: 42 sc
R12: (5 sc, dec) x 6 (36)
R13: (4 sc, dec) x 6 (30)
R14: (3 sc, dec) x 6 (24)
R15: (2 sc, dec) x 6 (18)
R16: (sc, dec) x 6 (12)
R17: 6 dec (6)`;
const limb = `R1: 6 sc in MR (6)
R2: 6 inc (12)
R3–5: 12 sc
R6: (sc, dec) x 4 (8)
R7–9: 8 sc`;
function sample() {
  const body = newPart('גוף', '#9970ad', ball.replace('R8–11: 42 sc', 'R8–13: 42 sc')
    .replace(/R(1[2-7]):/g, (_, n) => 'R' + (+n + 2) + ':'));
  const head = newPart('ראש', '#cc9fd3', ball);
  const one = newPart('יד ימין', '#cc9fd3', limb);
  const two = newPart('יד שמאל', '#cc9fd3', limb);
  head.connection = {target:body.id,row:19,start:1,end:6,offset:[0,0,0]};
  one.connection = {target:body.id,row:10,start:8,end:12,offset:[0,0,0]};
  two.connection = {target:body.id,row:10,start:31,end:35,offset:[0,0,0]};
  return {id:id(),name:'בובת לבנדר',kind:'אמיגורומי',parts:[head,body,one,two],active:head.id};
}
function openingSample() {
  const body=newPart('גוף 48 עיניים','#a67ac1',`R13–20: 48 sc
R21: (6 sc, dec) x 6
R22: (5 sc, dec) x 6
R23: (4 sc, dec) x 6
R24: (3 sc, dec) x 6
R25: (2 sc, dec) x 6
R26: (sc, dec) x 6
R27: 6 dec`);
  const leg=`R1: 6 sc in MR
R2: 6 inc
R3: (sc, inc) x 6
R4: (2 sc, inc) x 6
R5–12: 24 sc`;
  const left=newPart('רגל שמאל 24 עיניים','#a67ac1',leg);
  const right=newPart('רגל ימין 24 עיניים','#a67ac1',leg);
  return {id:id(),name:'דוגמה · גוף ושתי רגליים',kind:'אמיגורומי',parts:[body,left,right],active:body.id};
}
function load() {
  try { const data=JSON.parse(localStorage.getItem(key)); if (Array.isArray(data?.projects)) return data; }
  catch {}
  const project=sample();
  return {projects:[project],current:project.id};
}
const data=load();
const project = () => data.projects.find(p => p.id === data.current) ?? data.projects[0];
const part = () => project()?.parts.find(p => p.id === project().active) ?? project()?.parts[0];
const byId = value => project()?.parts.find(p => p.id === value);
const parsePart = item => parsePattern(item.pattern,item.mode,{calculateCounts:true});
function refreshPattern(showAll) {
  const input=el('pattern');
  const item=part();
  const text=capitalizePattern(input.value);
  const start=text.slice(0,input.selectionStart).split('\n');
  const end=text.slice(0,input.selectionEnd).split('\n');
  const active=showAll ? -1 : end.length-1;
  const counts=parsePattern(text,item.mode,{calculateCounts:true}).counts;
  const next=formatPatternCounts(text,counts,active);
  if (next!==input.value) {
    const lines=next.split('\n');
    const offset=prefix=>lines.slice(0,prefix.length-1).reduce((n,line)=>n+line.length+1,0)
      +Math.min(prefix.at(-1).length,lines[prefix.length-1]?.length ?? 0);
    const direction=input.selectionDirection;
    input.value=next;
    input.setSelectionRange(offset(start),offset(end),direction);
  }
  item.pattern=next;
}
function save() {
  try {localStorage.setItem(key,JSON.stringify(data)); return true;}
  catch {return false;}
}
let assembly=false, free=false, pending, dialogAction, stage, changeFrame, models=new Map();
let hoveredAttachment=null;
let sewPreview=null;
let assemblyStep='overview';
let rowFocus=null, selectedRows=[], rowDraft=null;
let eyeHits=[], pairSource=null, pairDraft=null;
const view=el('viewport');
const camera=new T.PerspectiveCamera(34,1,.01,3000);
const scene=new T.Scene();
scene.add(new T.HemisphereLight('#fff4fc','#796483',2.1));
const keyLight=new T.DirectionalLight('#fff5ea',2.65);
keyLight.position.set(3,7,8);
scene.add(keyLight);
const rim=new T.DirectionalLight('#ead7fa',1.7);
rim.position.set(-6,2,-5);
scene.add(rim);
let renderer, controls;
try {
  const canvas=document.createElement('canvas');
  const context=canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'high-performance'});
  if (!context) throw Error('WebGL2');
  renderer=new T.WebGLRenderer({canvas,context,alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.7));
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1;
 } catch {
  const canvas=document.createElement('canvas');
  const context=canvas.getContext('2d');
  if (context) renderer={
    domElement:canvas,
    setSize(w,h) {
      const ratio=Math.min(window.devicePixelRatio,1.5);
      canvas.width=w*ratio;
      canvas.height=h*ratio;
    },
    render(scene,camera) {
      const w=canvas.width, h=canvas.height;
      context.clearRect(0,0,w,h);
      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld();
      const lines=[];
      const point=new T.Vector3();
      const world=new T.Vector3();
      function projectPoint(worldPoint) {
        point.copy(worldPoint).project(camera);
        return [(point.x+1)*w/2,(1-point.y)*h/2];
      }
      const normal = new T.Vector3();
      const firstEdge = new T.Vector3();
      const secondEdge = new T.Vector3();
      stage?.children.forEach(group=>{
        const color=new T.Color(group.userData.color);
        const threadSize=group.userData.thickness;
        const core=group.userData.core;
        if (core) {
          const position=core.geometry.attributes.position;
          const index=core.geometry.index;
          const vertices=Array.from({length:position.count},(_,i)=>{
            const v=new T.Vector3().fromBufferAttribute(position,i).applyMatrix4(group.matrixWorld);
            return {world:v, depth:-point.copy(v).applyMatrix4(camera.matrixWorldInverse).z, xy:projectPoint(v)};
          });
          for (let i=0;i<index.count;i+=3) {
            const a=vertices[index.getX(i)], b=vertices[index.getX(i+1)], c=vertices[index.getX(i+2)];
            if (Math.min(a.depth,b.depth,c.depth)<camera.near) continue;
            normal.crossVectors(firstEdge.subVectors(b.world,a.world),secondEdge.subVectors(c.world,a.world)).normalize();
            const light=.49+.25*Math.abs(normal.x*.38+normal.y*.60+normal.z*.70);
            lines.push({depth:(a.depth+b.depth+c.depth)/3, coords:[a.xy,b.xy,c.xy], color, light, fill:true});
          }
        }
        for (const thread of group.userData.threads) {
          const middle=thread[Math.floor(thread.length/2)];
          world.copy(middle).applyMatrix4(group.matrixWorld);
          point.copy(world).applyMatrix4(camera.matrixWorldInverse);
          const depth=-point.z;
          if (depth<camera.near) continue;
          const light=.72+.26*Math.max(0,Math.min(1,.5+world.y*.035+world.z*.035));
          const width=Math.max(.75,threadSize*h/(depth*Math.tan(T.MathUtils.degToRad(camera.fov/2))));
          const coords=thread.map(position=>{
            point.copy(position).applyMatrix4(group.matrixWorld).project(camera);
            return [(point.x+1)*w/2,(1-point.y)*h/2];
          });
          lines.push({depth,width,coords,color,light});
        }
      });
      lines.sort((a,b)=>b.depth-a.depth);
      context.lineCap='round';
      context.lineJoin='round';
      for (const {width,coords,color,light,fill} of lines) {
        context.beginPath();
        context.moveTo(...coords[0]);
        for (const xy of coords.slice(1)) context.lineTo(...xy);
        if (fill) {
          context.closePath();
          context.fillStyle=color.clone().multiplyScalar(light).getStyle();
          context.fill();
          continue;
        }
        context.lineWidth=width;
        context.strokeStyle=color.clone().multiplyScalar(light*.72).getStyle();
        context.stroke();
        context.lineWidth=width*.73;
        context.strokeStyle=color.clone().multiplyScalar(light*1.1).getStyle();
        context.stroke();
      }
    }
  };
}
if (renderer) {
  view.prepend(renderer.domElement);
  controls=new OrbitControls(camera,renderer.domElement);
  controls.minDistance=.1;
  controls.maxDistance=2600;
  controls.addEventListener('change',paint);
  new ResizeObserver(() => { resize(); paint(); }).observe(view);
}

function resize() {
  if (!renderer) return;
  const {clientWidth:w,clientHeight:h}=view;
  if (w && h) { camera.aspect=w/h; camera.updateProjectionMatrix(); renderer.setSize(w,h,false); }
}
function paint() {
  if (!renderer || changeFrame) return;
  changeFrame=requestAnimationFrame(() => {changeFrame=0;renderer.render(scene,camera);updatePlacementMarker();updateSewGuide();});
}
function fit() {
  if (!controls || !stage) return;
  resize();
  const box=new T.Box3().setFromObject(stage);
  const center=box.isEmpty() ? new T.Vector3() : box.getCenter(new T.Vector3());
  const bounds=box.isEmpty() ? new T.Vector3(2,2,2) : box.getSize(new T.Vector3());
  const radius=Math.min(bounds.length()/2,Math.max(bounds.x,bounds.y,bounds.z)*.67);
  let elevation=.26;
  if (!assembly && part().mode==='oval') elevation=1.55;
  else if (!assembly && models.get(part().id)?.openRound) elevation=.92;
  const direction=new T.Vector3(.38,elevation,1).normalize();
  const vertical=T.MathUtils.degToRad(camera.fov/2);
  const half=Math.min(vertical,Math.atan(Math.tan(vertical)*camera.aspect));
  camera.position.copy(center).addScaledVector(direction,Math.max(1,radius*1.08/Math.sin(half)));
  controls.target.copy(center);
  controls.update();
  paint();
}
function release(object) {
  object?.traverse(node => {node.geometry?.dispose();node.material?.dispose();});
}
function status(id,message,warning=false) {
  el(id).textContent=message;
  el(id).classList.toggle('error',warning);
}
function correctLavenderLegs() {
  const item=project();
  if(!assembly || item.lavenderLegCorrection || !/לבנדר|lavender/i.test(item.name)) return '';
  const bodies=item.parts.filter(part=>/גוף|בטן|\bbody\b|\btorso\b/i.test(part.name));
  const namedLegs=item.parts.filter(part=>/רגל|\blegs?\b|\bfoot\b/i.test(part.name));
  const legacyGroups=new Map();
  for(const part of item.parts) {
    const link=part.connection;
    if(!link?.opening || link.eye || link.targetSide!=='bottom') continue;
    if(!legacyGroups.has(link.opening)) legacyGroups.set(link.opening,[]);
    legacyGroups.get(link.opening).push(part);
  }
  const candidates=[...legacyGroups.values()].filter(group=>group.length===2 &&
    group[0].connection.target===group[1].connection.target);
  const legacy=candidates.length===1 ? candidates[0] : null;
  const body=bodies.length===1 ? bodies[0] : legacy && byId(legacy[0].connection.target);
  if(!body) return '';
  const legs=namedLegs.length===2 ? namedLegs : legacy?.filter(leg=>leg.connection.target===body.id);
  if(legs?.length!==2) return '';
  legs.sort((a,b)=>Number(/ימין|right/i.test(a.name))-Number(/ימין|right/i.test(b.name)));
  if(item.eyePairs?.some(pair=>pair.legs.some(leg=>legs.some(part=>part.id===leg.part)))) return '';
  if(legs.some(part=>part.connection?.target && part.connection.target!==body.id)) return '';
  const target=models.get(body.id)?.openings.find(row=>row.side==='bottom');
  const openings=legs.map(part=>models.get(part.id)?.openings.find(row=>row.side==='top'));
  if(!target || openings.some(opening=>!opening) ||
     openings.reduce((sum,row)=>sum+row.stitches.length,0)!==target.stitches.length)
    return 'חיבור רגלי הלבנדר דורש שני סיבובים פתוחים שתואמים לסיבוב הגוף הראשון.';
  if(legs.some(leg=>!attachmentAllowed(leg.id,body.id))) return '';
  const pair={id:id(),legs:legs.map((part,i)=>{
    const opening=openings[i];
    return {part:part.id,row:opening.number,stitch:openingStart(models.get(part.id),opening,i,2,0),
      count:opening.stitches.length};
  })};
  for(const leg of legs) detachOpening(leg);
  (item.eyePairs ??=[]).push(pair);
  for(const [partId,link] of pairConnections(pair,body.id,target.number)) byId(partId).connection=link;
  item.lavenderLegCorrection=true;
  save();
  assemblyFields();
  return 'חיבור רגלי הלבנדר עודכן. הרגליים מחוברות בחצי־עמוד לסיבוב '+target.number+' של הגוף.';
}
function rebuild(refit=false) {
  clearTimeout(pending);
  const hadOpenRound=models.get(part().id)?.openRound;
  if (stage) {scene.remove(stage);release(stage);}
  stage=new T.Group();
  scene.add(stage);
  models=new Map();
  let total=0, rowCount=0, message='';
  (assembly ? project().parts : [part()]).forEach(item => {
    const parsed=parsePart(item);
    if (parsed.error && !message) message=(assembly ? item.name+' · ' : '')+parsed.error;
    total+=parsed.rows.reduce((sum,r)=>sum+r.stitches.length,0);
    rowCount+=parsed.rows.length;
    if (!renderer || !parsed.rows.length) return;
    const model=buildPart(item,parsed);
    if (item.mode!=='oval') model.group.rotation.z=Math.PI;
    stage.add(model.group);
    models.set(item.id,model);
  });
  const correction=correctLavenderLegs();
  const pairs=project().eyePairs ?? [];
  const effectiveLink=item=>{
    const pair=pairDraft && pairs.find(entry=>entry.id===pairDraft.pair);
    return (pair && pairConnections(pair,pairDraft.target,pairDraft.row).get(item.id)) ?? item.connection;
  };
  const joins=new Map();
  if (assembly) for (const item of project().parts) {
    const link=effectiveLink(item);
    if (!link?.opening) continue;
    if (!joins.has(link.opening)) joins.set(link.opening,[]);
    joins.get(link.opening).push(item);
  }
  const joined=new Map();
  const groups=[];
  for (const items of joins.values()) {
    items.sort((a,b)=>effectiveLink(a).start-effectiveLink(b).start);
    const link=effectiveLink(items[0]);
    const target=models.get(link.target);
    const rim=joiningRing(target,link.row,link.targetSide,Boolean(link.eye));
    const chain=link.chain ?? 0;
    let count=chain*items.length;
    const joints=items.map((item,i)=>{
      const spec=effectiveLink(item);
      const child=models.get(item.id);
      const opening=child?.openings.find(entry=>entry.side===spec.childSide &&
        (spec.sourceRow===undefined || entry.number===spec.sourceRow));
      if (!opening || spec.target!==link.target || spec.sourceCount!==undefined &&
          opening.stitches.length!==spec.sourceCount) return null;
      const width=opening.stitches.length;
      const skip=spec.skip ?? 0;
      const angle=spec.sourceAngle ?? 0;
      const first=spec.first ?? openingStart(child,opening,i,items.length,skip,angle);
      if (skip>=width || first>width) return null;
      count+=width-skip;
      return {child,opening,count:width,skip,first,angle,eye:spec.eye};
    });
    if (!rim || count!==rim.stitches.length || joints.some(joint=>!joint)) {
      message ||= 'עיני החיבור השתנו. בחרי מחדש את הפתחים ואת שורת היעד.';
      continue;
    }
    const group={target,rim,joints,chain};
    groups.push(group);
    items.forEach(item=>joined.set(item.id,group));
  }
  if (assembly) {
    const placed=new Set();
    const occupied=new Set();
    let root=0;
    const finished=new Set();
    function layoutLink(item) {
      const preview=rowDraft ?? sewPreview;
      return preview?.child===item.id ? preview.link : effectiveLink(item);
    }
    function waitsForSide(item) {
      const visited=new Set();
      while(item && !visited.has(item.id)) {
        visited.add(item.id);
        const link=layoutLink(item);
        if(link?.kind==='sideRows') return true;
        item=byId(link?.target);
      }
      return false;
    }
    function layout(item) {
      const model=models.get(item?.id);
      if (!model || placed.has(item.id) || occupied.has(item.id)) return;
      occupied.add(item.id);
      const preview=rowDraft ?? sewPreview;
      const staged=preview?.child===item.id ? preview : null;
      const link=layoutLink(item);
      const target=models.get(link?.target);
      const joint=!staged && joined.get(item.id);
      const sourceRow=model.frames.find(row=>row.number===link?.sourceRow);
      const targetRow=target?.frames.find(row=>row.number===link.row);
      const whole=link?.kind==='rows' && sourceRow && targetRow && (!link.rimSide ||
        model.openings.some(rim=>rim.number===link.sourceRow && rim.side===link.rimSide) &&
        sourceRow.stitches.length===link.sourceCount && targetRow.stitches.length===link.sourceCount);
      const seam=target && link.kind==='sideRows' && sideSeam(model,link.sourceRow,target,link.row,link.centerStitch);
      const side=seam && !seam.error && seam.source.stitches.length===link.sourceCount &&
        seam.start===link.start && seam.end===link.end;
      const anchor=target && !link.opening && link.kind!=='rows' && link.kind!=='sideRows' && anchorAt(target,link.row,link.start,link.end);
      if (joint) {
        layout(byId(link.target));
        placeJoin(joint);
      } else if (whole) {
        layout(byId(link.target));
        joinRows(model,link.sourceRow,target,link.row,link.rimSide);
      } else if (side) {
        layout(byId(link.target));
        joinSide(model,link.sourceRow,target,link.row,link.centerStitch);
      } else if (anchor) {
        if (!placed.has(link.target)) layout(byId(link.target));
        sewRange(model,target,link.row,link.start,link.end,link.angle,anchor);

      } else {
        if (link?.target && !message) message='מיקום החיבור של '+item.name+' אינו זמין בהוראות הנוכחיות';
        const box=new T.Box3().setFromObject(model.group);
        const width=box.max.x-box.min.x;
        if (link?.position) model.group.position.fromArray(link.position);
        else {
          model.group.position.x=root+width/2;
          root+=width+1.2;
        }
      }
      if (link?.offset) model.group.position.add(new T.Vector3(...link.offset));
      if (!staged && (whole || side || anchor)) {
        const row=link.sourceRow ?? nearestStitch(model,target.group.localToWorld(anchor.p.clone()))?.row;
        model.poseReady=poseAttachedPart(model,row,item.pose,target);
      }
      model.group.updateWorldMatrix(true,false);
      placed.add(item.id);
    }
    // Opening joins can reshape a target row or move its part.
    project().parts.filter(item=>!waitsForSide(item)).forEach(layout);
    function placeJoin(group) {
      if(finished.has(group)) return;
      finished.add(group);
      const parent=joined.get(group.target.group.userData.part);
      if(parent) placeJoin(parent);
      if (group.joints.some(joint=>joint.child.group.userData.part===(rowDraft ?? sewPreview)?.child)) return;
      const entries=continueRound(group.target,group.rim,group.joints,group.chain).map(entry=>{
        const source=group.joints[entry.slot];
        return {...entry,part:source.child.group.userData.part,row:source.opening.number};
      });
      (group.target.joinMapping ??=new Map()).set(group.rim.number,entries);
      if (group.joints.length===2 && group.joints.every(joint=>joint.eye)) stage.add(eyeJoinYarn(group.joints));
      for(const joint of group.joints) {
        const child=byId(joint.child.group.userData.part);
        joint.child.poseReady=poseAttachedPart(joint.child,joint.opening.number,child.pose,group.target);
      }
    }
    groups.forEach(placeJoin);
    for(const pair of pairs) {
      if(pair.legs.some(leg=>joined.has(leg.part))) continue;
      const joints=pairJoints(pair);
      if(!joints) {message ||= 'אחת מעיני החיבור בין הרגליים השתנתה. בחרי מחדש את העיניים.';continue;}
      const points=joints.map(joint=>joint.child.group.localToWorld(joint.opening.stitches[joint.eye-1].p.clone()));
      placeEyePair(joints,points[0].lerp(points[1],.5));
      stage.add(eyeJoinYarn(joints));
    }
    project().parts.forEach(layout);
  }
  el('empty').hidden=Boolean(renderer && models.size);
  el('empty').firstElementChild.textContent=renderer ? 'המודל יופיע כאן לאחר הזנת הוראות תקינות' : 'התצוגה דורשת תמיכה ב־WebGL 2 במכשיר';
  el('previewMeta').textContent=assembly ? models.size+' חלקים בתצוגה' : total+' עיניים · '+rowCount+' שורות';
  if (assembly) status('assemblyStatus',message || correction || (assemblyStep==='overview' ? 'בחרי הוספת חיבור או הנעת חלקים' : assemblyStep==='pose' ? 'בחרי חלק מחובר ושני את התנוחה שלו' : free ? 'גררי את החלק הנבחר על פני המסך' : 'סמני מקום במודל או הזיני נקודת חיבור'),Boolean(message));
  else status('status', message || (total ? 'התצוגה מעודכנת' : 'הזיני את הוראות הסריגה לחלק'),Boolean(message));
  refreshStitchNumbers();
  refreshRowPicker();
  refreshOpeningTargets();
  refreshPoseParts();
  renderPlacement();
  const openRound=models.get(part().id)?.openRound;
  if (refit || (!assembly && openRound && !hadOpenRound) || controls?.target.lengthSq() === 0 && camera.position.lengthSq() === 0) fit();
  else paint();
}
function partTabs() {
  el('parts').replaceChildren();
  for (const item of project().parts) {
    const b=document.createElement('button');
    const dot=document.createElement('span');
    dot.className='dot';
    dot.style.background=item.color;
    b.append(dot,document.createTextNode(item.name));
    b.type='button';
    b.classList.toggle('active',item.id===part().id);
    b.onclick=()=>{project().active=item.id;refresh();};
    el('parts').append(b);
  }
  const b=document.createElement('button');
  b.textContent='＋ חלק';
  b.onclick=()=>openDialog('part');
  el('parts').append(b);
}
function selectOptions(field,items,active) {
  const select=el(field);
  select.replaceChildren(...items.map(item=>new Option(item.name,item.id,false,item.id===active)));
}
function attachmentAllowed(selected,target) {
  const visited=new Set();
  for (let item=byId(target);item;item=byId(item.connection?.target)) {
    if (item.id===selected || visited.has(item.id)) return false;
    visited.add(item.id);
  }
  return true;
}
function placementText(link) {
  const destination=(byId(link.target)?.name ?? 'חלק יעד')+' · שורה '+link.row;
  if(link.kind==='rows') return destination;
  return destination+' · '+
    (link.start===link.end ? 'עין '+link.start : 'עיניים '+link.start+'–'+link.end);
}
function shownAttachment() {
  return hoveredAttachment ?? part()?.connection;
}
function renderPlacement() {
  const link=rowDraft?.link ?? shownAttachment();
  el('placement').hidden=!assembly || !link?.target;
  el('placement').textContent=link?.target ? ((byId(rowDraft?.child)?.name ?? part().name)+(['rows','sideRows'].includes(link.kind) ? ' · שורה '+link.sourceRow : '')+' ← '+placementText(link)) : '';
}
function updatePlacementMarker() {
  const marker=el('placementMarker');
  const link=shownAttachment();
  const model=assembly && link?.target && models.get(link.target);
  const anchor=model && link.kind!=='rows' && anchorAt(model,link.row,link.start,link.end);
  if (!anchor) { marker.hidden=true; return; }
  const point=model.group.localToWorld(anchor.p).project(camera);
  marker.hidden=point.z< -1 || point.z>1 || Math.abs(point.x)>1 || Math.abs(point.y)>1;
  marker.textContent='R'+link.row+' · '+link.start+(link.end!==link.start ? '–'+link.end : '');
  marker.style.left=(point.x+1)*50+'%';
  marker.style.top=(1-point.y)*50+'%';
}
function projectMarker(element,model,point) {
  const p=model.group.localToWorld(point.clone()).project(camera);
  element.hidden=Math.abs(p.x)>1 || Math.abs(p.y)>1 || Math.abs(p.z)>1;
  element.style.left=(p.x+1)*50+'%';
  element.style.top=(1-p.y)*50+'%';
}
function updateSewGuide() {
  const guide=el('sewGuide');
  guide.replaceChildren();
  const label=el('rowLabel');
  const focused=models.get(rowFocus?.part);
  const row=focused?.frames.find(item=>item.number===rowFocus.row);
  if(row) {
    const frame=row.stitches[rowFocus.stitch-1] ?? row.stitches[0];
    label.textContent=(byId(rowFocus.part)?.name ?? '')+' · שורה '+row.number;
    projectMarker(label,focused,frame.p);
  } else label.hidden=true;
  function markRow(model,row,start=1,count=row.stitches.length,isSource=false) {
    for(let i=0;i<count;i++) {
      const frame=row.stitches[(start-1+i)%row.stitches.length];
      const mark=document.createElement('span');
      mark.className=isSource ? 'row-source' : '';
      projectMarker(mark,model,frame.p);
      guide.append(mark);
    }
  }
  let observed=assemblyStep==='rowJoin' && assembly ? selectedRows : [];
  if(rowFocus?.marked && !observed.some(item=>item.part===rowFocus.part && item.row===rowFocus.row))
    observed=[...observed,rowFocus];
  for (const [i,item] of observed.entries()) {
    const model=models.get(item.part);
    const line=model?.frames.find(row=>row.number===item.row);
    const join=rowDraft?.link ?? part().connection;
    if(line && i===0 && join?.kind==='sideRows') {
      markRow(model,line,join.start,(join.end-join.start+line.stitches.length)%line.stitches.length+1);
    } else if(line && i===0 && el('rowJoinType').value==='sideRows' && assemblyStep==='rowJoin') {
      markRow(model,line,item.stitch,1);
    } else if(line) markRow(model,line,1,line.stitches.length,i===1);
  }
  if(assembly && assemblyStep==='rowJoin' && el('rowJoinType').value==='eyePair') {
    for(const eye of eyeHits) {
      const item=models.get(eye.part);
      const row=item?.frames.find(line=>line.number===eye.row);
      if(row) markRow(item,row,eye.stitch,1,true);
    }
  }
  const link=assembly && sewPreview?.link;
  const target=link && models.get(link.target);
  const stitchRow=target?.frames?.find(entry=>entry.number===link.row);
  if(stitchRow) markRow(target,stitchRow,link.start,(link.end-link.start+stitchRow.stitches.length)%stitchRow.stitches.length+1);
}
function refreshRowPicker() {
  if (!assembly || assemblyStep!=='rowJoin') return;
  const input=el('rowPickPart');
  const previous=input.value;
  input.replaceChildren(...project().parts.filter(item=>models.has(item.id)).map(item=>new Option(item.name,item.id,false,previous===item.id)));
  refreshRowOptions();
}
function refreshRowOptions() {
  const input=el('rowPickRow');
  const previous=input.value;
  input.replaceChildren(...(models.get(el('rowPickPart').value)?.frames ?? [])
    .map(row=>new Option('שורה '+row.number,row.number,false,String(row.number)===previous)));
}
function joiningRing(model,number,side,allowInterior=false) {
  if(!model || model.layout==='rows') return null;
  const opening=model.openings.find(row=>row.number===number && (!side || row.side===side));
  if(opening || !allowInterior) return opening;
  const row=model.frames.find(frame=>frame.number===number);
  return row && {...row,side};
}
function pairJoints(pair) {
  const joints=pair.legs.map(leg=>{
    const child=models.get(leg.part);
    const opening=joiningRing(child,leg.row,leg.side ?? 'top');
    return opening?.stitches.length===leg.count && opening.stitches[leg.stitch-1] ?
      {child,opening,count:leg.count,eye:leg.stitch} : null;
  });
  return joints.every(Boolean) ? joints : null;
}
function pairConnections(pair,target,row) {
  const result=new Map();
  let start=1;
  for(const leg of pair.legs) {
    const end=start+leg.count-1;
    const childSide=leg.side ?? 'top';
    result.set(leg.part,{opening:pair.id,target,row,targetSide:childSide==='top' ? 'bottom' : 'top',childSide,
      start,end,sourceRow:leg.row,sourceCount:leg.count,first:leg.stitch,eye:leg.stitch,offset:[0,0,0]});
    start=end+1;
  }
  return result;
}
function removePair(pair) {
  for(const item of project().parts)
    if(item.connection?.opening===pair.id) item.connection=null;
  project().eyePairs=project().eyePairs.filter(value=>value!==pair);
}
function pickEye(hit) {
  const other=eyeHits.length===1 && eyeHits[0].part!==hit.part ? eyeHits[0] : null;
  const opening=joiningRing(models.get(hit.part),hit.row,other?.side);
  if(!opening?.stitches[hit.stitch-1]) {
    updateRowJoin(other ? 'בחרי עין בפתח בצד המתאים של החלק השני.' : 'בחרי עין בשורה פתוחה.');
    return;
  }
  const eye={...hit,side:opening.side,count:opening.stitches.length};
  eyeHits=other ? [other,eye] : [eye];
  rowFocus={...hit,marked:false};
  updateRowJoin();
  paint();
}
function eyePairAt(hit) {
  return hit && project().eyePairs?.find(pair=>pair.legs.some(leg=>leg.part===hit.part && leg.row===hit.row));
}
function stagePairToRow(pair,hit) {
  pairSource=pair.id;
  selectedRows=pair.legs.map(member=>({...member,marked:true}));
  if(!hit) {updateRowJoin();return;}
  const side=(pair.legs[0].side ?? 'top')==='top' ? 'bottom' : 'top';
  const ring=joiningRing(models.get(hit.part),hit.row,side,true);
  const count=pair.legs.reduce((sum,member)=>sum+member.count,0);
  if(!pairJoints(pair) || ring?.stitches.length!==count ||
      pair.legs.some(member=>!attachmentAllowed(member.part,hit.part))) {
    updateRowJoin('בחרי בחלק אחר שורה מעגלית או אובלית עם '+count+' עיניים שמתאימה לפתח המשותף.');
    return;
  }
  selectedRows.push({...hit,marked:true});
  pairDraft={pair:pair.id,target:hit.part,row:hit.row};
  updateRowJoin();
  rebuild(true);
}
function updateRowJoin(text) {
  const format=item=>(byId(item.part)?.name ?? '')+' · שורה '+item.row;
  const [target,source]=selectedRows;
  const type=el('rowJoinType').value;
  const side=type==='sideRows';
  if(type==='eyePair' || pairSource) {
    const eye=type==='eyePair';
    el('rowPickEyeField').hidden=!eye;
    el('rowPickEyeLabel').textContent='מספר עין';
    const formatEye=item=>format(item)+' · עין '+item.stitch;
    el('rowJoinInstruction').textContent=text ?? (eye ? (eyeHits.length===2 ?
      eyeHits.map(formatEye).join(' ↔ ')+' · שמרי את חיבור העיניים' : eyeHits.length ?
      formatEye(eyeHits[0])+' · בחרי עין בפתח של החלק השני' : 'בחרי עין בפתח של החלק הראשון.') :
      pairDraft ? 'הפתח המשותף הותאם לשורה '+pairDraft.row+' · בדקי ושמרי' :
      'הפתח המשותף נבחר. לחצי פעמיים על שורה מתאימה בחלק אחר.');
    el('saveRows').disabled=eye ? eyeHits.length!==2 : !pairDraft;
    el('saveRows').textContent=eye ? 'שמירת חיבור עיניים' : 'שמירת חיבור';
    el('detachRows').hidden=true;
    return;
  }
  el('rowPickEyeLabel').textContent='מרכז התפר בגוף';
  el('saveRows').textContent='שמירת חיבור';
  const join=rowDraft?.link;
  el('rowPickEyeField').hidden=!side || Boolean(target);
  el('rowJoinInstruction').textContent=text ?? (side && join ? format(source)+' · '+join.sourceCount+' עיניים מתקפלות ל־'+Math.floor(join.sourceCount/2)+' זוגות'+(join.sourceCount%2 ? ' ועין קצה אחת' : '')+' ← '+placementText(join)+' · בדקי ושמרי' : side && !target ? 'לחצי על עין בגוף, במרכז המקום שבו תרצי לחבר את החלק.' : side && !source ? 'עכשיו לחצי על החלק שמתחבר לצד. שורת הפתח הקרובה ללחיצה תיבחר.' : null) ?? (source ? format(source)+' ↔ '+format(target)+' · בדקי את החיבור ושמרי' :
    target ? format(target)+' נבחרה. לחצי פעמיים על שורה בחלק השני.' :
      'לחצי על שורת יעד כדי לראות את המספר, ולחצי שוב כדי לבחור את כל השורה.');
  el('saveRows').disabled=!rowDraft;
  el('detachRows').hidden=!['rows','sideRows'].includes(part()?.connection?.kind);
}
function pickSideRow(hit,fromModel) {
  if(rowDraft) return;
  const target=selectedRows[0];
  if(!target || target.part===hit.part) {
    rowFocus={...hit,marked:true};
    selectedRows=[rowFocus];
    updateRowJoin();
    paint();
    return;
  }
  const child=models.get(hit.part);
  if(fromModel) {
    const frameIndex=number=>child.frames.findIndex(frame=>frame.number===number);
    const hitIndex=frameIndex(hit.row);
    const opening=child.openings.reduce((closest,rim)=>!closest ||
      Math.abs(frameIndex(rim.number)-hitIndex)<Math.abs(frameIndex(closest.number)-hitIndex) ? rim : closest,null);
    if(opening && opening.number!==hit.row)
      hit={...hit,row:opening.number,stitch:Math.min(hit.stitch,opening.stitches.length)};
  }
  const destination=models.get(target.part);
  const seam=sideSeam(child,hit.row,destination,target.row,target.stitch);
  if(seam.error || !attachmentAllowed(hit.part,target.part)) {
    updateRowJoin(seam.error || 'החיבור הזה ייצור מעגל בין החלקים. בחרי שורת יעד אחרת.');
    paint();
    return;
  }
  rowFocus={...hit,marked:true};
  selectedRows=[target,rowFocus];
  rowDraft={child:hit.part,link:{kind:'sideRows',target:target.part,row:target.row,
    sourceRow:hit.row,centerStitch:target.stitch,start:seam.start,end:seam.end,
    sourceCount:seam.source.stitches.length,offset:[0,0,0]}};
  rebuild(true);
  updateRowJoin();
}
function inspectRow(hit,fromModel=false) {
  const type=assembly && assemblyStep==='rowJoin' ? el('rowJoinType').value : '';
  if(type==='eyePair') {pickEye(hit);return;}
  if(type==='sideRows') {pickSideRow(hit,fromModel);return;}
  const repeated=rowFocus?.part===hit.part && rowFocus.row===hit.row;
  rowFocus={...hit,stitch:repeated ? rowFocus.stitch : hit.stitch,marked:repeated ? !rowFocus.marked : false};
  if(assembly && assemblyStep==='rowJoin' && rowFocus.marked && !rowDraft && !pairDraft) {
    let target=selectedRows[0];
    const markedPair=type==='rows' && eyePairAt(hit);
    const existingPair=type==='rows' && eyePairAt(target);
    if(markedPair || existingPair) {
      if(!markedPair || !existingPair || markedPair.id===existingPair.id) {
        stagePairToRow(markedPair || existingPair,markedPair ? existingPair ? null : target : rowFocus);
      } else updateRowJoin('בחרי שורת יעד אחת עבור הפתח המשותף.');
      paint();
      return;
    }
    let child=rowFocus;
    let opening=type==='rows' && joiningRing(models.get(child.part),child.row);
    if(type==='rows' && !opening && target && target.part!==hit.part) {
      const candidate=joiningRing(models.get(target.part),target.row);
      const count=models.get(hit.part)?.frames.find(frame=>frame.number===hit.row)?.stitches.length;
      if(candidate && candidate.stitches.length===count && attachmentAllowed(target.part,hit.part)) {
        child=target;
        target=rowFocus;
        opening=candidate;
      }
    }
    if(!target || target.part===hit.part) selectedRows=[rowFocus];
    else if(!attachmentAllowed(child.part,target.part)) {
      updateRowJoin('בחירת השורות הזאת תיצור מעגל בין החלקים. נסי לבחור קודם את החלק השני.');
      paint();
      return;
    } else {
      const kind=el('rowJoinType').value;
      const link={kind,target:target.part,row:target.row,sourceRow:child.row,offset:[0,0,0]};
      const targetCount=models.get(target.part)?.frames.find(frame=>frame.number===target.row)?.stitches.length;
      if(opening && opening.stitches.length===targetCount)
        Object.assign(link,{rimSide:opening.side,sourceCount:targetCount});
      selectedRows=[target,child];
      rowDraft={child:child.part,link};
      rebuild(true);
    }
    updateRowJoin();
  }
  if(assembly && assemblyStep==='rowJoin' && repeated && !rowFocus.marked && !rowDraft && !pairDraft) {
    if(pairSource && eyePairAt(hit)?.id===pairSource) {pairSource=null;selectedRows=[];}
    selectedRows=selectedRows.filter(item=>item.part!==hit.part || item.row!==hit.row);
    updateRowJoin();
  }
  paint();
}
el('rowPickPart').addEventListener('change',refreshRowOptions);
el('rowPick').onclick=()=>{
  const partId=el('rowPickPart').value;
  if(el('rowPickRow').value!=='') inspectRow({part:partId,row:+el('rowPickRow').value,stitch:Math.max(1,Math.min(models.get(partId)?.frames.find(row=>row.number===+el('rowPickRow').value)?.stitches.length ?? 1,+el('rowPickEye').value || 1))});
};
el('resetRows').onclick=()=>{
  rowFocus=null;selectedRows=[];rowDraft=null;eyeHits=[];pairSource=null;pairDraft=null;
  updateRowJoin();rebuild(true);
};
el('rowJoinType').addEventListener('change',()=>el('resetRows').click());
el('saveRows').onclick=()=>{
  const type=el('rowJoinType').value;
  if(type==='eyePair') {
    if(eyeHits.length!==2) return;
    for(const old of [...(project().eyePairs ?? [])]) {
      if(old.legs.some(leg=>eyeHits.some(eye=>eye.part===leg.part))) removePair(old);
    }
    for(const eye of eyeHits) {const item=byId(eye.part);detachOpening(item);item.connection=null;}
    const pair={id:id(),legs:eyeHits};
    (project().eyePairs ??=[]).push(pair);
    el('rowJoinType').value='rows';
    refresh(true);
    status('assemblyStatus','חיבור העיניים נשמר. בחרי את שורת הפתח המשותף ואת שורת היעד.');
    return;
  }
  if(pairDraft) {
    const pair=project().eyePairs.find(item=>item.id===pairDraft.pair);
    const links=pairConnections(pair,pairDraft.target,pairDraft.row);
    for(const partId of links.keys()) detachOpening(byId(partId));
    for(const [partId,link] of links) byId(partId).connection=link;
    refresh(true);
    status('assemblyStatus','הפתח המשותף חובר לשורת היעד.');
    return;
  }
  if(!rowDraft) return;
  const {child,link}=rowDraft;
  const item=byId(child);
  detachOpening(item);
  item.connection=link;
  project().active=item.id;
  refresh(true);
  status('assemblyStatus',link.kind==='sideRows' ? 'תפר הצד נשמר · '+placementText(link) : 'החיבור נשמר לפי שתי השורות');
};
el('detachRows').onclick=()=>{part().connection=null;refresh(true);};
function assemblyControls() {
  el('sewPanel').hidden=assemblyStep!=='sew';
  el('openingJoin').hidden=assemblyStep!=='round';
  el('posePanel').hidden=assemblyStep!=='pose';
  el('poseMode').hidden=!assembly;
  el('poseMode').setAttribute('aria-pressed',assembly && assemblyStep==='pose');
  el('rowJoinPanel').hidden=assemblyStep!=='rowJoin';
  updateRowJoin();
  el('cancelSew').hidden=!sewPreview;
  el('sewRotate').hidden=!sewPreview;
  el('free').textContent=free ? 'גרירה פעילה' : 'הפעלת גרירה';
}
function chooseAssemblyStep(step) {
  assemblyStep=step;
  free=step==='sew';
  el('sewPrecision').open=false;
  refresh(false);
}
let poseFrame=0;
function showPoseValues() {
  const item=byId(el('posePart').value);
  for(const axis of ['lift','forward']) {
    const control=el('pose-'+axis);
    control.disabled=!item;
    control.value=item?.pose?.[axis] ?? 0;
    el('pose-value-'+axis).textContent=control.value+'°';
  }
  for(const id of ['poseRelax','poseSit','poseReset']) el(id).disabled=!item;
}
function refreshPoseParts() {
  if(!assembly || assemblyStep!=='pose') return;
  const control=el('posePart');
  const previous=control.value || part().id;
  const attached=project().parts.filter(item=>item.connection?.target && models.get(item.id)?.poseReady);
  selectOptions('posePart',attached,previous);
  el('poseHint').textContent=attached.length ? 'בחרי חלק ברשימה או לחצי עליו במודל. התפר נשאר במקום בזמן ההנעה.' : 'חברי חלק כדי שתוכלי להניע אותו.';
  showPoseValues();
}
function storePose(lift,forward) {
  const item=byId(el('posePart').value);
  if(!item) return;
  item.pose={lift,forward};
  showPoseValues();
  save();
  if(!poseFrame) poseFrame=requestAnimationFrame(()=>{
    poseFrame=0;
    if(assembly && assemblyStep==='pose') rebuild(false);
  });
}
el('poseMode').onclick=()=>chooseAssemblyStep(assemblyStep==='pose' ? 'overview' : 'pose');
el('posePart').addEventListener('change',showPoseValues);
for(const axis of ['lift','forward']) el('pose-'+axis).addEventListener('input',()=>{
  storePose(+el('pose-lift').value,+el('pose-forward').value);
});
el('poseRelax').onclick=()=>storePose(-66,0);
el('poseSit').onclick=()=>storePose(0,85);
el('poseReset').onclick=()=>storePose(0,0);
el('addConnection').onclick=()=>chooseAssemblyStep('rowJoin');
el('cancelSew').onclick=()=>refresh(false);
function refreshStitchNumbers() {
  const list=el('stitchNumbers');
  list.replaceChildren();
  if (!assembly) return;
  const row=models.get(el('target').value)?.frames.find(entry=>entry.number===+el('anchorRow').value);
  if (!row) return;
  const mapped=models.get(el('target').value)?.joinMapping?.get(row.number);
  row.stitches.forEach((_,i)=>{
    const b=document.createElement('button');
    b.type='button';
    b.textContent=i+1;
    const entry=mapped?.[i];
    const source=entry?.chain ? 'שרשרת חיבור · עין '+entry.chain : entry ?
      (byId(entry.part)?.name ?? '')+' · שורה '+entry.row+' · עין '+entry.stitch : '';
    b.title=source;
    b.setAttribute('aria-label','עין '+(i+1)+' בשורה '+row.number+(source ? ' · '+source : ''));
    b.onclick=()=>{
      el('anchorStart').value=i+1;
      el('anchorEnd').value=i+1;
      hoveredAttachment={target:el('target').value,row:row.number,start:i+1,end:i+1};
      renderPlacement();paint();
      if(source) status('assemblyStatus','עין '+(i+1)+' מגיעה מ־'+source);
    };
    list.append(b);
  });
}
for (const id of ['target','anchorRow','anchorStart','anchorEnd']) el(id).addEventListener('input',()=>{
  if (id==='target' || id==='anchorRow') refreshStitchNumbers();
  const target=el('target').value;
  const row=+el('anchorRow').value;
  const start=+el('anchorStart').value;
  const end=+el('anchorEnd').value;
  hoveredAttachment=models.has(target) && anchorAt(models.get(target),row,start,end) ? {target,row,start,end} : null;
  renderPlacement();paint();
});
function readOpening(value) {
  const [partId,side]=value.split(':');
  const model=models.get(partId);
  const opening=model?.openings.find(rim=>rim.side===side);
  return opening ? {partId,opening} : null;
}
function openingLabel(opening) {
  return (opening.side==='bottom' ? 'תחתון' : 'עליון')+' · שורה '+opening.number+
    ' · '+opening.stitches.length+' עיניים';
}
function refreshOpeningTargets() {
  if (!assembly) return;
  const field=el('openingTarget');
  const previous=field.value;
  const options=[];
  for (const item of project().parts) for (const opening of models.get(item.id)?.openings ?? []) {
    const value=item.id+':'+opening.side;
    options.push(new Option(item.name+' · '+openingLabel(opening),value,false,previous===value));
  }
  field.replaceChildren(...options);
  if (!previous || !options.some(item=>item.value===previous)) {
    const preferred=options.find(option=>option.value===part().id+':bottom');
    if (preferred) field.value=preferred.value;
  }
  refreshOpeningSources();
}
function refreshOpeningSources() {
  const target=readOpening(el('openingTarget').value);
  const sources=el('openingSources');
  const previous=new Map([...sources.querySelectorAll('.opening-source')].map(row=>[
    row.querySelector('input[type=checkbox]').value,
    {selected:row.querySelector('input[type=checkbox]').checked,first:row.querySelector('.source-first').value,
      skip:row.querySelector('.source-skip').value,angle:row.querySelector('.source-angle').value}
  ]));
  sources.replaceChildren();
  if (target) for (const item of project().parts) {
    if (!attachmentAllowed(item.id,target.partId)) continue;
    for (const opening of models.get(item.id)?.openings ?? []) {
      if (opening.side===target.opening.side) continue;
      const label=document.createElement('label');
      const check=document.createElement('input');
      check.type='checkbox';
      check.value=item.id+':'+opening.side;
      check.checked=previous.get(check.value)?.selected ?? false;
      check.addEventListener('input',openingSelection);
      label.append(check,document.createTextNode(item.name+' · '+openingLabel(opening)));
      const line=document.createElement('div');
      line.className='opening-source';
      line.append(label);
      const fields=document.createElement('div');
      fields.className='options';
      for(const [key,title,min,max] of [['first','עין ראשונה (0 אוטומטי)',0,opening.stitches.length],
        ['skip','דילוג בסוף הפתח',0,opening.stitches.length-1],['angle','סיבוב החלק במעלות',-360,360]]) {
        const field=document.createElement('label');
        const input=document.createElement('input');
        input.className='source-'+key;
        input.type='number';
        input.min=min;
        input.max=max;
        input.value=previous.get(check.value)?.[key] ?? 0;
        input.addEventListener('input',openingSelection);
        field.append(document.createTextNode(title),input);
        fields.append(field);
      }
      line.append(fields);
      sources.append(line);
    }
  }
  openingSelection();
}
function openingSelection() {
  const target=readOpening(el('openingTarget').value);
  const children=[...el('openingSources').querySelectorAll('.opening-source')].flatMap(line=>{
    const checkbox=line.querySelector('input[type=checkbox]');
    if(!checkbox.checked) return [];
    const child=readOpening(checkbox.value);
    return child ? [{...child,first:+line.querySelector('.source-first').value,skip:+line.querySelector('.source-skip').value,angle:+line.querySelector('.source-angle').value}] : [];
  });
  const chain=+el('openingChain').value;
  const valid=Number.isSafeInteger(chain)&&chain>=0&&chain<=24&&(!chain||children.length===2) &&
    children.every(child=>Number.isSafeInteger(child.first)&&child.first>=0&&child.first<=child.opening.stitches.length &&
      Number.isSafeInteger(child.skip)&&child.skip>=0&&child.skip<child.opening.stitches.length &&
      Number.isFinite(child.angle)&&Math.abs(child.angle)<=360);
  const counts=children.map(child=>child.opening.stitches.length-child.skip);
  const sum=counts.reduce((a,b)=>a+b,0)+chain*children.length;
  const wanted=target?.opening.stitches.length ?? 0;
  el('joinOpenings').disabled=!valid || !children.length || sum!==wanted;
  const expression=counts.join(' + ')+(chain ? ' + '+chain*children.length+' בשרשרת' : '');
  status('openingStatus',!valid && children.length ? 'בדקי את נקודות ההתחלה, הדילוגים והשרשרת' : target ?
    (counts.length ? expression+' = '+sum+' מתוך '+wanted+' עיניים' : 'בחרי פתחים שסכומם '+wanted+' עיניים') :
    'אין בפרויקט פתחים זמינים לחיבור',Boolean(children.length && (!valid || sum!==wanted)));
  return {target,children,chain};
}
function detachOpening(item) {
  const group=item.connection?.opening;
  if (!group) return;
  for (const part of project().parts) if (part.connection?.opening===group) part.connection=null;
}
el('openingTarget').addEventListener('input',refreshOpeningSources);
el('openingChain').addEventListener('input',openingSelection);
el('joinOpenings').onclick=()=>{
  const {target,children,chain}=openingSelection();
  if (el('joinOpenings').disabled) return;
  for (const child of children) detachOpening(byId(child.partId));
  for (const item of project().parts) {
    if (item.connection?.opening && item.connection.target===target.partId &&
        item.connection.targetSide===target.opening.side) detachOpening(item);
  }
  const opening=id();
  let start=1;
  for (const [i,child] of children.entries()) {
    const count=child.opening.stitches.length;
    const end=start+count-child.skip-1;
    const first=child.first || openingStart(models.get(child.partId),child.opening,i,children.length,child.skip,child.angle);
    byId(child.partId).connection={opening,target:target.partId,targetSide:target.opening.side,
      childSide:child.opening.side,row:target.opening.number,start,end,offset:[0,0,0],
      sourceRow:child.opening.number,sourceCount:count,skip:child.skip,first,chain,sourceAngle:child.angle};
    start=end+chain+1;
  }
  project().active=children[0].partId;
  refresh();
  status('openingStatus','הפתחים חוברו לאורך '+(start-1)+' עיניים');
};
el('openingDemo').onclick=()=>{
  const demo=openingSample();
  data.projects.push(demo);
  data.current=demo.id;
  refresh();
  el('openingChain').value=0;
  el('openingTarget').value=demo.active+':bottom';
  refreshOpeningSources();
  for (const option of el('openingSources').querySelectorAll('input')) option.checked=true;
  openingSelection();
};
function assemblyFields() {
  const selected=part();
  const link=selected.connection;
  const previous=el('target').value;
  selectOptions('child',project().parts,selected.id);
  const candidates=project().parts.filter(p=>attachmentAllowed(selected.id,p.id));
  selectOptions('target',candidates,link?.target ?? previous);
  el('anchorRow').value=link?.row ?? 1;
  el('anchorStart').value=link?.start ?? 1;
  el('anchorEnd').value=link?.end ?? 1;
  el('sewAngle').value=link?.angle ?? 0;
  el('attach').disabled=!candidates.length;
  el('detach').disabled=!link;
  renderHistory();
}
function renderHistory() {
  const parts=project().parts;
  const list=el('links');
  const action=el('connectionHistoryAction');
  action.hidden=true;
  el('cancelSelectedConnection').onclick=null;
  el('showSavedSide').hidden=true;
  list.replaceChildren();
  function entry(label,remove,hasDependents=false,showSide=null) {
    const button=document.createElement('button');
    button.textContent=label;
    button.setAttribute('aria-pressed','false');
    button.onclick=()=>{
      list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
      button.setAttribute('aria-pressed','true');
      el('connectionHistorySelection').textContent=hasDependents ?
        'ביטול חיבור העיניים יסיר גם את החיבור של הפתח המשותף לשורת היעד.' : label;
      action.hidden=false;
      el('showSavedSide').hidden=!showSide;
      el('showSavedSide').onclick=showSide;
      el('cancelSelectedConnection').onclick=()=>{
        remove();
        refresh(true);
        status('assemblyStatus','החיבור שנבחר בוטל.');
        (list.firstElementChild ?? el('connectionHistory').querySelector('summary')).focus();
      };
    };
    list.append(button);
  }
  const groups=new Set();
  for(const item of parts) {
    const link=item.connection;
    if(!link) continue;
    if(link.opening) {
      if(groups.has(link.opening)) continue;
      groups.add(link.opening);
      const names=parts.filter(member=>member.connection?.opening===link.opening).map(member=>member.name);
      entry(names.join(' + ')+' ↔ '+(byId(link.target)?.name ?? '')+' · שורה '+link.row,
        ()=>detachOpening(item));
      continue;
    }
    const label=link.kind==='rows' || link.kind==='sideRows' ?
      'שורה '+link.sourceRow+' ↔ '+placementText(link) : link.target ? placementText(link) : 'מיקום ידני';
    const showSide=link.kind==='sideRows' ? ()=>{
      project().active=item.id;
      el('rowJoinType').value='sideRows';
      chooseAssemblyStep('rowJoin');
      selectedRows=[{part:link.target,row:link.row,stitch:link.centerStitch,marked:true},
        {part:item.id,row:link.sourceRow,stitch:1,marked:true}];
      rowFocus=selectedRows[1];
      updateRowJoin('תפר צד שמור · '+placementText(link)+' · לחצי על בחירה מחדש כדי לשנות אותו.');
      paint();
    } : null;
    entry(item.name+' · '+(showSide ? 'תפר צד · ' : '')+label,()=>{item.connection=null;},false,showSide);
  }
  for(const pair of project().eyePairs ?? []) {
    const label=pair.legs.map(member=>(byId(member.part)?.name ?? '')+' · שורה '+member.row+' · עין '+member.stitch).join(' ↔ ');
    entry('עין לעין · '+label,()=>removePair(pair),groups.has(pair.id));
  }
  if(!list.children.length) list.textContent='אין חיבורים שמורים.';
}
function refresh(refit=true) {
  hoveredAttachment=null;
  sewPreview=null;
  rowDraft=null;rowFocus=null;selectedRows=[];eyeHits=[];pairSource=null;pairDraft=null;
  save();
  const current=project();
  const selected=part();
  el('noProjects').hidden=Boolean(current);
  el('projectContent').hidden=!current;
  el('workspace').hidden=!selected;
  el('noParts').hidden=Boolean(selected);
  el('editMode').disabled=!selected;
  el('assemblyMode').disabled=!selected;
  if(!selected) {
    clearTimeout(pending);
    if(stage) {scene.remove(stage);release(stage);stage=null;}
    models=new Map();
    if(current) {
      el('projectName').textContent=current.name;
      el('projectInfo').textContent=current.kind+' · 0 חלקים';
      partTabs();
    }
    return;
  }
  el('projectName').textContent=current.name;
  el('projectInfo').textContent=current.kind+' · '+current.parts.length+' חלקים · שמירה מקומית';
  el('editor').hidden=assembly;
  el('assembly').hidden=!assembly;
  assemblyControls();
  el('editMode').classList.toggle('active',!assembly);
  el('assemblyMode').classList.toggle('active',assembly);
  el('previewTitle').textContent=assembly ? 'הפרויקט המורכב' : part().name+' בתלת־ממד';
  el('free').classList.toggle('active',free);
  el('free').setAttribute('aria-pressed',free);
  el('viewHelp').textContent=assembly && free ? 'גררי את החלק הנבחר כדי להזיז אותו · צבטי לזום' : 'לחצי על שורה למספור · גררי לסיבוב';
  for (const field of ['partName','mode','yarn','hook','color','stitch','pattern']) el(field).value=field==='pattern' ? formatPatternCounts(capitalizePattern(part().pattern),parsePart(part()).counts) : part()[field==='partName'?'name':field];
  el('deletePart').disabled=false;
  partTabs();
  assemblyFields();
  rebuild(refit);
}
for (const field of ['partName','mode','yarn','hook','color','stitch','pattern']) {
  el(field).addEventListener('input',event=>{
    const input=el(field);
    if (field==='pattern' && event.isComposing) return;
    if (field==='pattern') refreshPattern(false);
    const item=part();
    const value=input.value;
    if ((field==='yarn'||field==='hook') && (!value || +value<+el(field).min || +value>+el(field).max)) return;
    if (field==='partName') {
      item.name=value.trim() || 'חלק';
      partTabs();
      el('previewTitle').textContent=item.name+' בתלת־ממד';
    } else if (field==='yarn' || field==='hook') {
      const gauge={yarn:item.yarn,hook:item.hook,[field]:value};
      for (const sibling of project().parts) Object.assign(sibling,gauge);
    } else item[field]=value;
    if (field==='mode') refreshPattern(true);
    const stored=save();
    if (!stored) el('projectInfo').textContent='שמירה מקומית לא זמינה';
    clearTimeout(pending);
    pending=setTimeout(()=>rebuild(field==='mode' || field==='hook' || field==='yarn' || models.size===0),165);
    if (field==='color') partTabs();
  });
}
el('pattern').addEventListener('beforeinput',event=>{
  const input=event.currentTarget;
  if (event.isComposing || input.selectionStart!==input.selectionEnd) return;
  const newline=event.inputType==='insertLineBreak' || event.inputType==='insertParagraph';
  if (!newline && !event.inputType.startsWith('insert')) return;
  const caret=input.selectionStart;
  const start=caret===0 ? 0 : input.value.lastIndexOf('\n',caret-1)+1;
  const nextBreak=input.value.indexOf('\n',caret);
  const end=nextBreak<0 ? input.value.length : nextBreak;
  const line=input.value.slice(start,end);
  const match=line.match(/\s+\(\d+\)(?=\s*(?:[;#]|$))/);
  const countStart=match ? start+match.index : end;
  const countEnd=match ? countStart+match[0].length : end;
  if (newline && event.cancelable && caret>=countStart && line.trim() && !/^\s*r\d+\s*:\s*$/i.test(line)) {
    const number=nextPatternRow(input.value.slice(0,end),part().mode);
    const prefix=input.value.slice(end+1).match(/^\s*(?:r\s*)?\d+(?:\s*[-–—]\s*(?:r\s*)?\d+)?\s*[:.)]/i) ? '' : 'R'+number+': ';
    event.preventDefault();
    input.setRangeText('\n'+prefix,end,end,'end');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  } else if (!newline && caret>countStart && caret<=countEnd) {
    input.setSelectionRange(countStart,countStart);
  }
});
el('pattern').addEventListener('blur',()=>{refreshPattern(true);save();});
el('pattern').addEventListener('compositionend',event=>event.currentTarget.dispatchEvent(new Event('input')));
let deletion=null;
function openDialog(action) {
  dialogAction=action;
  const listing=action==='list';
  const deleting=action==='delete';
  el('dialogTitle').textContent=listing?'הפרויקטים שלי':deleting?(deletion.kind==='project'?'מחיקת פרויקט':'מחיקת חלק'):
    action==='part'?'חלק חדש':'פרויקט חדש';
  el('nameField').hidden=listing||deleting;
  el('dialogName').required=!listing&&!deleting;
  el('dialogName').value='';
  el('kindField').hidden=action!=='project';
  el('confirm').hidden=listing;
  el('confirm').textContent=deleting?'מחיקה':'יצירה';
  el('deleteMessage').hidden=!deleting;
  if(deleting) el('deleteMessage').textContent='למחוק את ״'+deletion.item.name+'״?';
  el('projectList').hidden=!listing;
  el('projectList').replaceChildren(...(listing?data.projects.map(p=>{
    const row=document.createElement('div');
    row.className='project-entry';
    const b=document.createElement('button');
    b.type='button';b.textContent=p.name+' · '+p.kind;
    b.onclick=()=>{data.current=p.id;assembly=false;free=false;el('dialog').close();refresh();};
    const remove=document.createElement('button');
    remove.type='button';remove.className='danger';remove.textContent='מחיקה';
    remove.setAttribute('aria-label','מחיקת פרויקט '+p.name);
    remove.onclick=()=>{deletion={kind:'project',item:p};openDialog('delete');};
    row.append(b,remove);
    return row;
  }):[]));
  if(listing && !data.projects.length) el('projectList').textContent='אין פרויקטים שמורים.';
  if(!el('dialog').open) el('dialog').showModal();
}
el('dialogForm').onsubmit=e=>{
  e.preventDefault();
  if(dialogAction==='delete') {
    const {kind,item}=deletion;
    deletion=null;
    if(kind==='project') {
      data.projects=data.projects.filter(entry=>entry!==item);
      if(data.current===item.id) data.current=data.projects[0]?.id ?? null;
    } else deleteSelectedPart(item);
    assembly=false;free=false;
    el('dialog').close();
    refresh();
    return;
  }
  const name=el('dialogName').value.trim();
  if (!name) return;
  const first=newPart(dialogAction==='project'?'חלק ראשון':name);
  if (dialogAction==='project') {
    const current={id:id(),name,kind:el('projectKind').value,parts:[first],active:first.id};
    data.projects.push(current);
    data.current=current.id;
  } else {
    first.yarn=part()?.yarn ?? first.yarn;
    first.hook=part()?.hook ?? first.hook;
    project().parts.push(first);
    project().active=first.id;
  }
  assembly=false;free=false;
  el('dialog').close();
  refresh();
};
el('cancel').onclick=()=>el('dialog').close();
el('projects').onclick=()=>openDialog('list');
el('newProject').onclick=()=>openDialog('project');
el('editMode').onclick=()=>{assembly=false;free=false;refresh();};
el('assemblyMode').onclick=()=>{assembly=true;assemblyStep='overview';free=false;refresh();};
el('free').onclick=()=>{
  free=!free;
  el('free').classList.toggle('active',free);
  el('free').setAttribute('aria-pressed',free);
  el('viewHelp').textContent=free ? 'גררי חלק כדי למקם אותו · צבטי לזום' : 'גררי לסיבוב · צבטי או גללי לזום';
  assemblyControls();
};
el('child').onchange=()=>{project().active=el('child').value;refresh(false);};
el('detach').onclick=()=>{detachOpening(part());part().connection=null;refresh();};
el('deletePart').onclick=()=>{
  const selected=part();
  if(selected) {deletion={kind:'part',item:selected};openDialog('delete');}
};
function deleteSelectedPart(selected) {
  const current=project();
  detachOpening(selected);
  for(const pair of [...(current.eyePairs ?? [])]) if(pair.legs.some(leg=>leg.part===selected.id)) removePair(pair);
  current.parts=current.parts.filter(item=>item!==selected);
  current.parts.forEach(item=>{if(item.connection?.target===selected.id)item.connection=null;});
  current.active=current.parts[0]?.id ?? null;
}
function connect(target,row,start,end,angle=0) {
  const selected=part();
  if (!models.has(selected.id)) {status('assemblyStatus','יש להזין הוראות לחלק שברצונך לחבר',true);return;}
  if (!attachmentAllowed(selected.id,target)) {
    status('assemblyStatus','החיבור הזה ייצור מעגל בין החלקים',true);return;
  }
  if (![row,start,end].every(Number.isSafeInteger) || !models.has(target) || !anchorAt(models.get(target),row,start,end)) {
    status('assemblyStatus','בדקי שמספר השורה והעיניים קיימים בחלק היעד',true);return;
  }
  detachOpening(selected);
  selected.connection={target,row,start,end,angle,offset:[0,0,0]};
  refresh(false);
  status('assemblyStatus','החלק חובר לשורה '+row+', עיניים '+start+'–'+end);
}
function sewingFields() {
  return {target:el('target').value,row:+el('anchorRow').value,start:+el('anchorStart').value,
    end:+el('anchorEnd').value,angle:+el('sewAngle').value || 0};
}
function previewAttachment(link) {
  const target=models.get(link.target);
  if (![link.row,link.start,link.end].every(Number.isSafeInteger) || !target || !attachmentAllowed(part().id,link.target) || !anchorAt(target,link.row,link.start,link.end)) {
    status('assemblyStatus','בחרי שורה וטווח עיניים תקינים לתצוגה מקדימה',true);
    return;
  }
  el('target').value=link.target;
  el('anchorRow').value=link.row;
  el('anchorStart').value=link.start;
  el('anchorEnd').value=link.end;
  el('sewAngle').value=link.angle ?? 0;
  sewPreview={child:part().id,link};
  assemblyControls();
  hoveredAttachment=link;
  rebuild(false);
  status('assemblyStatus','בדקי את החיבור על המודל ואז לחצי על שמירת חיבור');
}
el('previewSew').onclick=()=>previewAttachment(sewingFields());
for (const [id,degrees] of [['turnLeft',-15],['turnRight',15]]) el(id).onclick=()=>{
  const link=sewingFields();
  link.angle=(link.angle+degrees)%360;
  previewAttachment(link);
};
el('sewAngle').addEventListener('change',()=>{if(sewPreview) previewAttachment(sewingFields());});
el('attach').onclick=()=>{
  const {target,row,start,end,angle}=sewingFields();
  connect(target,row,start,end,angle);
};
el('reset').onclick=fit;
function zoom(multiplier) {
  if (!controls) return;
  const distance=camera.position.distanceTo(controls.target);
  const next=T.MathUtils.clamp(distance*multiplier,.1,2600);
  camera.position.sub(controls.target).multiplyScalar(next/distance).add(controls.target);
  controls.update();paint();
}
el('zoomOut').onclick=()=>zoom(1.23);
el('zoomIn').onclick=()=>zoom(.81);
if (renderer) {
  const canvas=renderer.domElement;
  const ray=new T.Raycaster();
  let gesture;
  function aim(e) {
    const r=canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera);
  }
  function pickTarget(dragged) {
    const candidates=[...models].filter(([id])=>attachmentAllowed(part().id,id));
    const hit=ray.intersectObjects(candidates.map(([,model])=>model.group),true)[0];
    if (!hit) return null;
    const target=hit.object.parent.userData.part;
    const model=models.get(target);
    const point=nearestStitch(model,hit.point);
    if (!point) return null;
    const range=dragged ? stitchRange(model,point.row,point.stitch,dragged) : {start:point.stitch,end:point.stitch};
    return {target,row:point.row,...range};
  }
  canvas.addEventListener('pointerdown',e=>{
    if (gesture || e.button!==0) return;
    gesture={x:e.clientX,y:e.clientY,id:e.pointerId};
    if (!assembly || !free) return;
    aim(e);
    const hit=ray.intersectObjects([...models.values()].map(model=>model.group),true)[0];
    if (!hit) return;
    const selected=hit.object.parent.userData.part;
    const model=models.get(selected);
    if (part().id!==selected) {
      project().active=selected;
      hoveredAttachment=null;
      partTabs();
      assemblyFields();
      refreshStitchNumbers();
      renderPlacement();
    }
    controls.enabled=false;
    canvas.setPointerCapture(e.pointerId);
    const plane=new T.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new T.Vector3()),model.group.position);
    const origin=ray.ray.intersectPlane(plane,new T.Vector3());
    if (origin) Object.assign(gesture,{plane,origin,position:model.group.position.clone(),model});
  },true);
  canvas.addEventListener('pointermove',e=>{
    if (!gesture?.model || e.pointerId!==gesture.id) return;
    aim(e);
    const current=ray.ray.intersectPlane(gesture.plane,new T.Vector3());
    if (!current) return;
    gesture.delta=current.sub(gesture.origin);
    gesture.model.group.position.copy(gesture.position).add(gesture.delta);
    gesture.model.group.updateWorldMatrix(true,true);
    let link=pickTarget(gesture.model);
    if (!link) {
      const box=new T.Box3().setFromObject(gesture.model.group);
      const bottom=box.getCenter(new T.Vector3());
      bottom.y=box.min.y;
      const screen=bottom.project(camera);
      ray.setFromCamera(new T.Vector2(screen.x,screen.y),camera);
      link=pickTarget(gesture.model);
    }
    hoveredAttachment=link;
    renderPlacement();
    paint();
  });
  function finish(e) {
    if (!gesture || e.pointerId!==gesture.id) return;
    const previous=gesture;
    gesture=null;
    controls.enabled=true;
    if (canvas.hasPointerCapture(e.pointerId) && previous.model) canvas.releasePointerCapture(e.pointerId);
    if (previous.model && e.type!=='pointerup') { refresh(false); return; }
    if (previous.delta?.lengthSq()>0) {
      if (hoveredAttachment) {
        previewAttachment({...hoveredAttachment,angle:+el('sewAngle').value || 0});
      } else {
        refresh(false);
        status('assemblyStatus','גררי את החלק עד שיגע בחלק יעד');
      }
      return;
    }
    if (e.type!=='pointerup' || Math.hypot(e.clientX-previous.x,e.clientY-previous.y)>6) return;
    aim(e);
    if (assembly && assemblyStep==='sew') {
      if (!free) {
        const link=pickTarget();
        if (link) previewAttachment({...link,angle:+el('sewAngle').value || 0});
      }
      return;
    }
    const hit=ray.intersectObjects([...models.values()].map(model=>model.group),true)[0];
    if (!hit) return;
    const model=hit.object.parent;
    if(assembly && assemblyStep==='pose' && models.get(model.userData.part)?.poseReady) {
      el('posePart').value=model.userData.part;
      showPoseValues();
      return;
    }
    const userData=hit.object.userData;
    const precise=userData.stitchOrder?.[Math.floor(hit.faceIndex/userData.facesPerStitch)];
    const point=precise ?? nearestStitch(models.get(model.userData.part),hit.point);
    if (point) inspectRow({part:model.userData.part,row:point.row,stitch:point.stitch},true);
  }
  canvas.addEventListener('pointerup',finish);
  canvas.addEventListener('pointercancel',finish);
  canvas.addEventListener('lostpointercapture',e=>{if(gesture?.id===e.pointerId && e.pointerType!=='mouse') finish(e);});
}
refresh();
