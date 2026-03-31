// Simple web implementation: camera capture -> extract avg color area -> color conversion -> freshness & days remaining -> mock traceability
const video = document.getElementById('video');
const canvas = document.getElementById('capture');
const btnScan = document.getElementById('btn-scan');
const rgbEl = document.getElementById('rgb');
const labEl = document.getElementById('lab');
const freshnessEl = document.getElementById('freshness');
const daysEl = document.getElementById('days');
const colorPreview = document.getElementById('color-preview');
const scanList = document.getElementById('scan-list');
const btnTrace = document.getElementById('btn-trace');
const traceDiv = document.getElementById('trace');
const foodTypeSelect = document.getElementById('food-type');
const tempInput = document.getElementById('temp');

let stream;

// Start camera
async function startCamera(){
  try{
    stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}, audio:false});
    video.srcObject = stream;
  }catch(e){
    alert('ต้องการสิทธิ์กล้องหรือไม่รองรับเบราว์เซอร์');
    console.error(e);
  }
}
startCamera();

// Utility: clamp
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));

// Extract average color from center strip region
function sampleColor(){
  const w = video.videoWidth;
  const h = video.videoHeight;
  if(!w||!h) return null;
  // canvas size
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  // draw current frame
  ctx.drawImage(video,0,0,w,h);
  // region: center horizontal strip (user should align strip here)
  const stripH = Math.floor(h * 0.12);
  const y = Math.floor(h/2 - stripH/2);
  const x = Math.floor(w * 0.1);
  const stripW = Math.floor(w * 0.8);
  const img = ctx.getImageData(x,y,stripW,stripH);
  const data = img.data;
  let r=0,g=0,b=0,count=0;
  // average with simple weighting (ignore near-transparent)
  for(let i=0;i<data.length;i+=4){
    const a = data[i+3];
    if(a<128) continue;
    r += data[i]; g += data[i+1]; b += data[i+2]; count++;
  }
  if(count===0) return null;
  r = Math.round(r/count); g = Math.round(g/count); b = Math.round(b/count);
  return {r,g,b};
}

// Simple white-balance normalization (gray-world)
function grayWorldAdjust({r,g,b}){
  // target average ~ 128
  const avg = (r+g+b)/3;
  if(avg<=0) return {r,g,b};
  const k = 128/avg;
  return {
    r: clamp(Math.round(r*k),0,255),
    g: clamp(Math.round(g*k),0,255),
    b: clamp(Math.round(b*k),0,255)
  };
}

// sRGB to XYZ then Lab conversion (D65)
function rgbToLab({r,g,b}){
  // normalize
  let R = r/255, G = g/255, B = b/255;
  // inverse sRGB companding
  const inv = v => v>0.04045? Math.pow((v+0.055)/1.055,2.4): v/12.92;
  R = inv(R); G = inv(G); B = inv(B);
  // sRGB D65
  let X = R*0.4124564 + G*0.3575761 + B*0.1804375;
  let Y = R*0.2126729 + G*0.7151522 + B*0.0721750;
  let Z = R*0.0193339 + G*0.1191920 + B*0.9503041;
  // reference white D65
  const Xn = 0.95047, Yn = 1.00000, Zn = 1.08883;
  X = X / Xn; Y = Y / Yn; Z = Z / Zn;
  const f = t => t>0.008856? Math.cbrt(t): (7.787*t + 16/116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  const L = 116*fy - 16;
  const a = 500*(fx - fy);
  const bVal = 200*(fy - fz);
  return {L: +L.toFixed(2), a: +a.toFixed(2), b: +bVal.toFixed(2)};
}

// Map Lab (or color) to Freshness Index (0-100)
// This is a simplified rule-based mapping for demo purposes.
// Real model should be trained on kinetics data.
function labToFreshness(lab, foodType){
  // Heuristic: for anthocyanin-based strips, L drop and a/b shift indicate degradation.
  // We'll combine L and a channel. Adjust baseline by food type shelf.
  // Normalize L (0..100) and a (~ -128..127)
  const La = clamp(lab.L,0,100)/100;
  // a normalized to -1..1
  const aNorm = clamp((lab.a+50)/100,0,1); // shift so purple/magenta yields mid-high
  // base freshness score
  let score = 0.6*La + 0.4*aNorm;
  // food-type prior: shorter shelf makes index degrade faster; here we slightly scale
  const shelf = Number(foodTypeSelect.selectedOptions[0].dataset.shelf || 7);
  const shelfFactor = clamp(7/shelf, 0.5, 2); // lower shelf -> higher factor to reduce freshness
  score = score / shelfFactor;
  score = clamp(Math.round(score*100),0,100);
  return score;
}

// Simple shelf-life predictor: days remaining = baseShelf * (freshness/100) * tempFactor
function predictDaysRemaining(freshness, baseShelfDays, tempC){
  // tempFactor: higher temp reduces remaining days (Arrhenius-like simplified)
  const tempFactor = Math.exp(-(tempC - 4)/10); // baseline 4°C
  const days = Math.max(0, Math.round(baseShelfDays * (freshness/100) * tempFactor));
  return days;
}

// Mock traceability data (simulate blockchain query)
async function fetchTraceabilityMock(foodType){
  // In real app, call backend that reads blockchain records.
  // Here return fabricated data.
  await new Promise(r=>setTimeout(r,500));
  const now = new Date();
  return {
    lot: 'LOT-'+Math.floor(Math.random()*900000+100000),
    farm: foodType==='strawberry'? 'Farm A (Thailand)' : foodType==='blueberry'? 'Farm B (Chile)' : 'Local Farm C',
    harvested: new Date(now.getTime() - 1000*60*60*24*6).toISOString().slice(0,10),
    transportTemps: [4,4,5,3],
    signatures: ['producer-sig','transporter-sig']
  };
}

// Save scan history (localStorage)
function saveScan(record){
  const key = 'anth_scan_history_v1';
  const arr = JSON.parse(localStorage.getItem(key) || '[]');
  arr.unshift(record);
  localStorage.setItem(key, JSON.stringify(arr.slice(0,50)));
  renderHistory();
}

function renderHistory(){
  const key = 'anth_scan_history_v1';
  const arr = JSON.parse(localStorage.getItem(key) || '[]');
  scanList.innerHTML = '';
  for(const r of arr){
    const li = document.createElement('li');
    li.innerHTML = `<div style="display:flex;gap:8px;align-items:center">
      <div style="width:28px;height:18px;background:${r.color};border:1px solid #ddd"></div>
      <div><strong>${r.food}</strong> • ${r.freshness}% • ${r.days}d<br><small>${r.time}</small></div>
    </div>`;
    scanList.appendChild(li);
  }
}
renderHistory();

// Main scan action
btnScan.addEventListener('click', async ()=>{
  const sample = sampleColor();
  if(!sample){
    alert('ไม่พบเฟรม กล้องอาจยังไม่พร้อมหรือไม่ได้ชี้ที่แถบสี ลองอีกครั้ง');
    return;
  }
  // WB adjust
  const adj = grayWorldAdjust(sample);
  // show preview
  colorPreview.style.background = `rgb(${adj.r},${adj.g},${adj.b})`;
  rgbEl.textContent = `${adj.r}, ${adj.g}, ${adj.b}`;
  // convert
  const lab = rgbToLab(adj);
  labEl.textContent = `L=${lab.L}, a=${lab.a}, b=${lab.b}`;
  // freshness
  const freshness = labToFreshness(lab, foodTypeSelect.value);
  freshnessEl.textContent = `${freshness}%`;
  // predict days
  const baseShelf = Number(foodTypeSelect.selectedOptions[0].dataset.shelf || 7);
  const days = predictDaysRemaining(freshness, baseShelf, Number(tempInput.value || 4));
  daysEl.textContent = `${days}`;
  // save
  const rec = {
    time: new Date().toLocaleString(),
    food: foodTypeSelect.value,
    color: `rgb(${adj.r},${adj.g},${adj.b})`,
    rgb: adj, lab, freshness, days
  };
  saveScan(rec);
});

// Traceability button
btnTrace.addEventListener('click', async ()=>{
  traceDiv.textContent = 'Loading trace...';
  const data = await fetchTraceabilityMock(foodTypeSelect.value);
  traceDiv.innerHTML = `
    <p><strong>Lot:</strong> ${data.lot}</p>
    <p><strong>Farm:</strong> ${data.farm}</p>
    <p><strong>Harvested:</strong> ${data.harvested}</p>
    <p><strong>Transport temps (°C):</strong> ${data.transportTemps.join(', ')}</p>
    <p><strong>Signatures:</strong> ${data.signatures.join(', ')}</p>
  `;
});

// Optional: auto-scan preview (for UX)
// If you want continuous scanning, you could call sampleColor periodically and update UI.
// For demo, kept to button-driven to control samples.
