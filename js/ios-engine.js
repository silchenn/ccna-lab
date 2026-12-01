/* CCNA Interactive Lab · simulated Cisco IOS command line.
   One lab: R1, R2 (routers, CISCO2911), DSW1 (Layer 3 switch, WS-C3560), ASW1 (Layer 2 switch, WS-C2960),
   plus devices you can't log into: ISP router, PC1, PC2 (behind ASW1) and PC3 (behind R2).
   The engine keeps real state (interfaces, VLANs, trunks, STP, routes, OSPF, NAT, CDP/LLDP, port security, SSH)
   and every show command and ping is computed from that state. No DOM access: runs in the browser or in Node. */
(function (root) {
'use strict';

// ---------------------------------------------------------------- utilities
const ip2n = s => s.split('.').reduce((a, o) => ((a * 256) + (+o)) >>> 0, 0) >>> 0;
const n2ip = n => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
const isIp = s => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && s.split('.').every(o => +o <= 255);
const lenMask = l => l === 0 ? 0 : (0xFFFFFFFF << (32 - l)) >>> 0;
const maskLen = m => { let n = ip2n(m), c = 0; while (n & 0x80000000) { c++; n = (n << 1) >>> 0; } return c; };
const okMask = m => { const inv = (~ip2n(m)) >>> 0; return ((inv + 1) & inv) >>> 0 === 0; };
const netN = (ip, len) => (ip2n(ip) & lenMask(len)) >>> 0;
const inNet = (ip, net, len) => netN(ip, len) === net;
const pad = (s, n) => { s = String(s); return s.length >= n ? s : s + ' '.repeat(n - s.length); };
const padL = (s, n) => { s = String(s); return s.length >= n ? s : ' '.repeat(n - s.length) + s; };
const clone = o => JSON.parse(JSON.stringify(o));
const SHORT = n => n.replace(/^GigabitEthernet/, 'Gi').replace(/^FastEthernet/, 'Fa').replace(/^Loopback/, 'Lo').replace(/^Vlan/, 'Vl');
const T7KEY = 'dsfd;kfoA,.iyewrkldJKDHSUBsgvca69834ncxv9873254k;fg87';
const type7 = pw => { const seed = 8; let o = String(seed).padStart(2, '0'); for (let i = 0; i < pw.length; i++) o += (pw.charCodeAt(i) ^ T7KEY.charCodeAt((seed + i) % 53)).toString(16).toUpperCase().padStart(2, '0'); return o; };
const fakeHash = (pw, salt) => { let h = 2166136261 >>> 0; const s = salt + pw; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } const A = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'; let o = ''; for (let k = 0; k < 43; k++){ h = Math.imul(h ^ (h >>> 13), 2654435761) >>> 0; o += A[h % 64]; } return `$9$${salt}$${o}`; };

// vlan lists as sorted, merged [lo, hi] ranges
const normR = rs => { const s = rs.map(r => [...r]).sort((a, b) => a[0] - b[0]), o = []; for (const r of s){ const l = o[o.length - 1]; if (l && r[0] <= l[1] + 1) l[1] = Math.max(l[1], r[1]); else o.push(r); } return o; };
const parseVl = s => { if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(s)) return null; const rs = s.split(',').map(p => { const [a, b] = p.split('-').map(Number); return [a, b ?? a]; }); return rs.every(([a, b]) => a >= 1 && b <= 4094 && a <= b) ? normR(rs) : null; };
const inR = (rs, v) => rs.some(([a, b]) => v >= a && v <= b);
const subR = (rs, xs) => { let o = rs.map(r => [...r]); for (const [xa, xb] of xs){ const n = []; for (const [a, b] of o){ if (xb < a || xa > b) n.push([a, b]); else { if (a < xa) n.push([a, xa - 1]); if (b > xb) n.push([xb + 1, b]); } } o = n; } return o; };
const fmtR = rs => rs.length ? rs.map(([a, b]) => a === b ? `${a}` : `${a}-${b}`).join(',') : 'none';
const ALL = [[1, 4094]];

// ---------------------------------------------------------------- devices and topology
const PHYS = { router:['GigabitEthernet0/0','GigabitEthernet0/1','GigabitEthernet0/2'], sw:[...Array.from({ length:24 }, (_, i) => `FastEthernet0/${i+1}`), 'GigabitEthernet0/1', 'GigabitEthernet0/2'] };
const MODEL = {
  router:{ plat:'CISCO2911/K9', img:'flash0:c2900-universalk9-mz.SPA.157-3.M8.bin', ver:'Cisco IOS Software, C2900 Software (C2900-UNIVERSALK9-M), Version 15.7(3)M8, RELEASE SOFTWARE (fc1)', short:'15.7', cdpPlat:'CISCO2911', cap:'R B S I' },
  l3sw:{ plat:'WS-C3560-24PS', img:'flash:c3560-ipservicesk9-mz.150-2.SE11.bin', ver:'Cisco IOS Software, C3560 Software (C3560-IPSERVICESK9-M), Version 15.0(2)SE11, RELEASE SOFTWARE (fc3)', short:'15.0', cdpPlat:'WS-C3560-', cap:'S I' },
  l2sw:{ plat:'WS-C2960-24TT-L', img:'flash:c2960-lanbasek9-mz.150-2.SE11.bin', ver:'Cisco IOS Software, C2960 Software (C2960-LANBASEK9-M), Version 15.0(2)SE11, RELEASE SOFTWARE (fc3)', short:'15.0', cdpPlat:'WS-C2960-', cap:'S I' },
};
const MACBASE = { R1:'00a1.b2c3.01', R2:'00a1.b2c3.02', DSW1:'0019.e86a.6f', ASW1:'001a.2b3c.4d' };
const isSw = d => d.kind !== 'router';
function mkIf(name, kind, dev){
  const phys = kind === 'phys';
  return { name, kind, desc:'', ip:null, mask:null, shut: phys ? dev.kind === 'router' : (name === 'Vlan1'), err:null,
    sw:{ mode:'auto', access:1, voice:null, native:1, allowed:clone(ALL), nonego:false, encap: dev.kind === 'l3sw' ? 'negotiate' : 'dot1q', routed:false },
    pf:false, bg:false, ps:{ on:false, max:1, viol:'shutdown', sticky:false, macs:[], vio:0 },
    nat:null, ospf:null, cost:null, pri:1, cdp:true, ltx:true, lrx:true, duplex:'auto', speed:'auto', dot1q:null };
}
function mkDev(name, kind, host){
  const d = { name, kind, host, ifs:{}, vlans:{ 1:'default' }, en:{ secret:null, pass:null }, spe:false, banner:null, domain:null, lookup:true, rsa:0,
    users:{}, ssh:null, lines:{ con:{ pw:null, login:null, timeout:null, sync:false }, vty:{ pw:null, login:null, transport:null, timeout:null } },
    routes:[], ospf:null, iprouting: kind === 'router', dgw:null, stp:{ mode:'pvst', prio:{} }, cdp:true, lldp:false, acl:{}, natRules:[], startup:null };
  (kind === 'router' ? PHYS.router : PHYS.sw).forEach(n => d.ifs[n] = mkIf(n, 'phys', d));
  if (kind !== 'router') d.ifs.Vlan1 = mkIf('Vlan1', 'svi', d);
  return d;
}
const LINKS = [
  ['R1','GigabitEthernet0/0','DSW1','GigabitEthernet0/2'],
  ['R1','GigabitEthernet0/1','ISP','GigabitEthernet0/0'],
  ['R1','GigabitEthernet0/2','R2','GigabitEthernet0/2'],
  ['DSW1','GigabitEthernet0/1','ASW1','GigabitEthernet0/1'],
  ['ASW1','FastEthernet0/1','PC1','eth0'],
  ['ASW1','FastEthernet0/2','PC2','eth0'],
  ['R2','GigabitEthernet0/0','LAN2','sw'],
];
const HOSTS = { PC1:{ ip:'192.168.10.10', len:24, gw:'192.168.10.1', mac:'0050.7966.6801' }, PC2:{ ip:'192.168.20.20', len:24, gw:'192.168.20.1', mac:'0050.7966.6802' }, PC3:{ ip:'192.168.2.10', len:24, gw:'192.168.2.1', mac:'0050.7966.6803' } };
const DEVS = [['R1','router'],['R2','router'],['DSW1','l3sw'],['ASW1','l2sw']];

function newLab(){
  const lab = { devs:{}, clock:Date.UTC(2026, 2, 1, 9, 0, 0), nat:{ R1:[], R2:[] }, natId:1, arp:{}, pings:[], prev:null, logs:{}, term:{} };
  DEVS.forEach(([n, k]) => { lab.devs[n] = mkDev(n, k, k === 'router' ? 'Router' : 'Switch'); lab.logs[n] = []; lab.term[n] = { mode:'U', ctx:null, hist:[], pending:null, off:false }; });
  lab.prev = snapshotStatus(lab);
  return lab;
}
const peerOf = (dn, ifn) => { for (const [a, ai, b, bi] of LINKS){ if (a === dn && ai === ifn) return { dev:b, ifn:bi }; if (b === dn && bi === ifn) return { dev:a, ifn:ai }; } return null; };
const ifNum = ifn => { const m = ifn.match(/(\d+)\/(\d+)$/); if (!m) return 0; return ifn.startsWith('Giga') && !/^GigabitEthernet0\/[0-2]$/.test(ifn) ? +m[2] : (ifn.startsWith('Fast') ? +m[2] : 24 + +m[2]); };

// ---------------------------------------------------------------- layer 1 / 2 status
function adminOk(lab, dn, ifn){ const d = lab.devs[dn]; if (!d) return true; const i = d.ifs[ifn]; return i && !i.shut && !i.err; }
function physUp(lab, dn, ifn){
  const d = lab.devs[dn], i = d.ifs[ifn]; if (!i || i.shut || i.err) return false;
  if (i.kind === 'lo') return true;
  if (i.kind === 'svi') return sviUp(lab, dn, +ifn.slice(4));
  if (i.kind === 'sub') return physUp(lab, dn, ifn.split('.')[0]);
  const p = peerOf(dn, ifn); if (!p) return false;
  return adminOk(lab, p.dev, p.ifn);
}
function dtp(a, b){
  const t = m => m === 'trunk';
  if (a === 'access' && b === 'access') return 'access';
  if ((a === 'access' && t(b)) || (b === 'access' && t(a))) return 'mismatch';
  if (a === 'access' || b === 'access') return 'access';
  if (t(a) && t(b)) return 'trunk';
  if (t(a) || t(b) || a === 'desirable' || b === 'desirable') return 'trunk';
  return 'access';
}
// operational mode of a switch port: 'routed' | 'trunk' | 'access' | 'down'
function opMode(lab, dn, ifn){
  const d = lab.devs[dn], i = d.ifs[ifn];
  if (i.sw.routed) return 'routed';
  const adm = i.sw.mode, p = peerOf(dn, ifn);
  if (adm === 'trunk' && i.sw.nonego) return 'trunk';
  if (p && lab.devs[p.dev] && isSw(lab.devs[p.dev]) && !lab.devs[p.dev].ifs[p.ifn].sw.routed){
    const pi = lab.devs[p.dev].ifs[p.ifn];
    const am = adm === 'trunk' ? 'trunk' : adm, bm = pi.sw.mode === 'trunk' ? 'trunk' : pi.sw.mode;
    if (i.sw.nonego && adm !== 'trunk') return 'access';
    if (pi.sw.nonego && adm !== 'trunk') return 'access';
    const r = dtp(am, bm);
    if (r === 'mismatch') return adm === 'trunk' ? 'trunk' : 'access';
    return r;
  }
  return adm === 'trunk' ? 'trunk' : 'access';
}
const vlanOk = (d, v) => d.vlans[v] !== undefined;
function portInVlan(lab, dn, ifn, v){
  const d = lab.devs[dn], i = d.ifs[ifn];
  if (i.kind !== 'phys' || !physUp(lab, dn, ifn) || !vlanOk(d, v)) return false;
  const m = opMode(lab, dn, ifn);
  if (m === 'access') return i.sw.access === v || i.sw.voice === v;
  if (m === 'trunk') return inR(i.sw.allowed, v);
  return false;
}
function sviUp(lab, dn, v){
  const d = lab.devs[dn], i = d.ifs['Vlan' + v];
  if (!i || i.shut || !vlanOk(d, v)) return false;
  return Object.keys(d.ifs).some(n => d.ifs[n].kind === 'phys' && portInVlan(lab, dn, n, v));
}
function lineState(lab, dn, ifn){
  const i = lab.devs[dn].ifs[ifn];
  if (i.shut) return ['administratively down', 'down'];
  if (i.err) return ['down', 'down'];
  return physUp(lab, dn, ifn) ? ['up', 'up'] : ['down', 'down'];
}

// ---------------------------------------------------------------- L2 segments (who can hear whom)
function segments(lab){
  const par = {}, f = x => { if (par[x] === undefined) par[x] = x; while (par[x] !== x){ par[x] = par[par[x]]; x = par[x]; } return x; };
  const u = (a, b) => { par[f(a)] = f(b); };
  const vk = (dn, v) => `${dn}|v${v}`;
  for (const [a, ai, b, bi] of LINKS){
    const A = lab.devs[a], B = lab.devs[b];
    if (A && !physUp(lab, a, ai)) continue;
    if (B && !physUp(lab, b, bi)) continue;
    const side = (dn, ifn) => {          // what a frame entering from this end joins
      const D = lab.devs[dn];
      if (!D) return { ext: dn === 'ISP' ? 'ISP|GigabitEthernet0/0' : dn };
      const i = D.ifs[ifn];
      if (D.kind === 'router') return { rtr:true, dn, ifn };
      if (i.sw.routed) return { ep:`${dn}|${ifn}` };
      return { sw:true, dn, ifn, mode:opMode(lab, dn, ifn) };
    };
    const x = side(a, ai), y = side(b, bi);
    const joinSw = (s, other) => {         // s is a switch port end, other is the far end
      const D = lab.devs[s.dn], i = D.ifs[s.ifn];
      if (other.sw){
        const ox = lab.devs[other.dn].ifs[other.ifn];
        if (s.mode === 'trunk' && other.mode === 'trunk'){
          for (const v of Object.keys(D.vlans).map(Number)){
            if (!inR(i.sw.allowed, v)) continue;
            const tagged = v !== i.sw.native, rv = tagged ? v : ox.sw.native;
            if (inR(ox.sw.allowed, rv) && vlanOk(lab.devs[other.dn], rv)) u(vk(s.dn, v), vk(other.dn, rv));
          }
        } else if (s.mode === 'access' && other.mode === 'access'){
          if (vlanOk(D, i.sw.access) && vlanOk(lab.devs[other.dn], ox.sw.access)) u(vk(s.dn, i.sw.access), vk(other.dn, ox.sw.access));
        } else if (s.mode === 'trunk'){ // far side access: only untagged native crosses
          if (vlanOk(D, i.sw.native) && inR(i.sw.allowed, i.sw.native) && vlanOk(lab.devs[other.dn], ox.sw.access)) u(vk(s.dn, i.sw.native), vk(other.dn, ox.sw.access));
        }
        return;
      }
      if (other.rtr){
        const R = lab.devs[other.dn];
        const untagged = s.mode === 'access' ? i.sw.access : i.sw.native;
        if (vlanOk(D, untagged) && (s.mode === 'access' || inR(i.sw.allowed, untagged))) u(vk(s.dn, untagged), `${other.dn}|${other.ifn}`);
        Object.values(R.ifs).filter(q => q.kind === 'sub' && q.name.startsWith(other.ifn + '.') && !q.shut && q.dot1q).forEach(q => {
          const v = q.dot1q.native ? untagged : q.dot1q.vid;
          if (q.dot1q.native){ if (vlanOk(D, v)) u(vk(s.dn, v), `${other.dn}|${q.name}`); return; }
          if (s.mode === 'trunk' && inR(i.sw.allowed, v) && vlanOk(D, v) && v !== i.sw.native) u(vk(s.dn, v), `${other.dn}|${q.name}`);
        });
        return;
      }
      if (other.ext){ const v = s.mode === 'access' ? i.sw.access : i.sw.native; if (vlanOk(D, v)) u(vk(s.dn, v), other.ext); return; }
      if (other.ep){ const v = s.mode === 'access' ? i.sw.access : i.sw.native; if (vlanOk(D, v)) u(vk(s.dn, v), other.ep); }
    };
    const key = s => s.rtr ? `${s.dn}|${s.ifn}` : s.ep ? s.ep : s.ext;
    if (x.sw) joinSw(x, y); else if (y.sw) joinSw(y, x); else u(key(x), key(y));
  }
  // SVIs join their VLAN
  for (const [dn] of DEVS){ const D = lab.devs[dn]; if (!isSw(D)) continue;
    Object.values(D.ifs).filter(i => i.kind === 'svi').forEach(i => { const v = +i.name.slice(4); if (sviUp(lab, dn, v)) u(`${dn}|${i.name}`, vk(dn, v)); }); }
  return f;
}
// every IP address that is up, with the segment it sits on
function endpoints(lab){
  const f = segments(lab), eps = [];
  for (const [dn] of DEVS){ const D = lab.devs[dn];
    for (const i of Object.values(D.ifs)){
      if (!i.ip || !physUp(lab, dn, i.name)) continue;
      if (isSw(D) && i.kind === 'phys' && !i.sw.routed) continue;
      eps.push({ node:dn, ifn:i.name, ip:i.ip, len:maskLen(i.mask), seg: i.kind === 'lo' ? `${dn}|${i.name}` : f(`${dn}|${i.name}`) });
    } }
  if (adminOk(lab, 'R1', 'GigabitEthernet0/1')) eps.push({ node:'ISP', ifn:'GigabitEthernet0/0', ip:'203.0.113.1', len:29, seg:f('ISP|GigabitEthernet0/0') });
  eps.push({ node:'ISP', ifn:'Loopback0', ip:'8.8.8.8', len:32, seg:'ISP|Lo0' });
  for (const [h, H] of Object.entries(HOSTS)){ const at = h === 'PC3' ? 'LAN2' : h; eps.push({ node:h, ifn:'eth0', ip:H.ip, len:H.len, seg:f(at) }); }
  return eps;
}

// ---------------------------------------------------------------- routing
const routes = (lab, dn, eps) => rtable(lab, dn, eps || endpoints(lab), ospfState(lab, eps));
function connectedOf(dn, eps){ const o = []; eps.filter(e => e.node === dn).forEach(e => { o.push({ code:'C', net:netN(e.ip, e.len), len:e.len, ad:0, metric:0, ifn:e.ifn }); if (e.len < 32 || e.ifn.startsWith('Loop')) o.push({ code:'L', net:ip2n(e.ip), len:32, ad:0, metric:0, ifn:e.ifn, local:true }); }); return o; }
function rtable(lab, dn, eps, os){
  const D = lab.devs[dn];
  if (!D){ // external nodes
    if (dn === 'ISP') return connectedOf('ISP', eps);
    const H = HOSTS[dn]; return [...connectedOf(dn, eps), { code:'S', net:0, len:0, ad:1, metric:0, nh:H.gw }];
  }
  const con = connectedOf(dn, eps);
  if (!D.iprouting) return con.filter(r => r.code === 'C');
  const out = [...con];
  const findCon = ip => con.filter(r => r.code === 'C' && inNet(ip, r.net, r.len)).sort((a, b) => b.len - a.len)[0];
  D.routes.forEach(r => {
    if (r.ifn && !physUp(lab, dn, r.ifn)) return;
    if (r.nh && !r.ifn && !findCon(r.nh)) return;
    out.push({ code:'S', net:netN(r.net, maskLen(r.mask)), len:maskLen(r.mask), ad:r.ad, metric:0, nh:r.nh, ifn:r.ifn || findCon(r.nh).ifn, st:r });
  });
  (os.routes[dn] || []).forEach(r => out.push(r));
  // best per prefix
  const best = {};
  out.forEach(r => { const k = `${r.net}/${r.len}`; if (r.code === 'L'){ best[k + 'L'] = r; return; } if (!best[k] || r.ad < best[k].ad) best[k] = r; });
  return Object.values(best);
}
function lookup(lab, dn, dst, eps, os){
  const D = lab.devs[dn];
  const tb = rtable(lab, dn, eps, os).filter(r => !r.local);
  const hit = tb.filter(r => inNet(dst, r.net, r.len)).sort((a, b) => b.len - a.len)[0];
  if (hit) return hit;
  if (D && !D.iprouting && D.dgw) return { code:'S', net:0, len:0, nh:D.dgw };
  return null;
}
function resolveEgress(lab, dn, r, eps, os){
  if (r.ifn) return eps.find(e => e.node === dn && e.ifn === r.ifn);
  const c = lookup(lab, dn, r.nh, eps, os); if (!c || !c.ifn || c.nh) return null;
  return eps.find(e => e.node === dn && e.ifn === c.ifn);
}

// ---------------------------------------------------------------- OSPF
function ospfIfs(lab, dn, eps){
  const D = lab.devs[dn]; if (!D || !D.ospf || (isSw(D) && !D.iprouting)) return [];
  return eps.filter(e => e.node === dn).map(e => {
    const i = D.ifs[e.ifn]; let area = null;
    if (i.ospf && i.ospf.pid === D.ospf.pid) area = i.ospf.area;
    else for (const n of D.ospf.nets){ const w = ip2n(n.wild), m = (~w) >>> 0; if (((ip2n(e.ip) & m) >>> 0) === ((ip2n(n.net) & m) >>> 0)){ area = n.area; break; } }
    if (area === null) return null;
    const passive = D.ospf.pdef ? !D.ospf.nopass.includes(e.ifn) : D.ospf.passive.includes(e.ifn);
    return { ...e, area, passive, cost: i.cost || 1, pri: i.pri };
  }).filter(Boolean);
}
function rid(lab, dn, eps){
  const D = lab.devs[dn]; if (D.ospf.rid) return D.ospf.rid;
  const mine = eps.filter(e => e.node === dn), lo = mine.filter(e => e.ifn.startsWith('Loop')), pool = lo.length ? lo : mine;
  if (!pool.length) return null; return n2ip(Math.max(...pool.map(e => ip2n(e.ip))));
}
function ospfState(lab, eps){
  eps = eps || endpoints(lab);
  const st = { ifs:{}, rid:{}, adj:[], routes:{}, mism:[] };
  for (const [dn] of DEVS){ st.ifs[dn] = ospfIfs(lab, dn, eps); if (st.ifs[dn].length || lab.devs[dn].ospf) st.rid[dn] = lab.devs[dn].ospf ? rid(lab, dn, eps) : null; }
  const names = Object.keys(st.ifs).filter(n => st.ifs[n].length && st.rid[n]);
  for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++){
    for (const x of st.ifs[names[a]]) for (const y of st.ifs[names[b]]){
      if (x.seg !== y.seg || x.passive || y.passive) continue;
      if (netN(x.ip, x.len) !== netN(y.ip, y.len) || x.len !== y.len) continue;
      if (x.area !== y.area){ st.mism.push({ a:names[a], b:names[b], x, y }); continue; }
      if (st.rid[names[a]] === st.rid[names[b]]) continue;
      st.adj.push({ a:names[a], b:names[b], x, y });
    }
  }
  // DR / BDR per segment
  st.role = {};
  const bySeg = {};
  names.forEach(n => st.ifs[n].forEach(i => { if (!i.passive) (bySeg[i.seg] = bySeg[i.seg] || []).push({ n, i }); }));
  Object.values(bySeg).forEach(list => { const c = list.filter(o => o.i.pri > 0 && st.adj.some(j => j.a === o.n || j.b === o.n)).sort((p, q) => q.i.pri - p.i.pri || ip2n(st.rid[q.n]) - ip2n(st.rid[p.n]));
    list.forEach(o => st.role[`${o.n}|${o.i.ifn}`] = o.i.pri === 0 ? 'DROTHER' : 'DROTHER'); if (c[0]) st.role[`${c[0].n}|${c[0].i.ifn}`] = 'DR'; if (c[1]) st.role[`${c[1].n}|${c[1].i.ifn}`] = 'BDR'; });
  // shortest paths
  const edges = {}; names.forEach(n => edges[n] = []);
  st.adj.forEach(j => { edges[j.a].push({ to:j.b, cost:j.x.cost, egress:j.x, nh:j.y.ip }); edges[j.b].push({ to:j.a, cost:j.y.cost, egress:j.y, nh:j.x.ip }); });
  const defo = names.filter(n => { const D = lab.devs[n]; return D.ospf.defo && D.routes.some(r => r.net === '0.0.0.0' && r.mask === '0.0.0.0'); });
  names.forEach(src => {
    const dist = { [src]:0 }, first = { [src]:null }, done = new Set();
    for (;;){ let u = null; for (const n in dist) if (!done.has(n) && (u === null || dist[n] < dist[u])) u = n; if (u === null) break; done.add(u);
      edges[u].forEach(e => { const nd = dist[u] + e.cost; if (dist[e.to] === undefined || nd < dist[e.to]){ dist[e.to] = nd; first[e.to] = u === src ? e : first[u]; } }); }
    const out = [], have = new Set(eps.filter(e => e.node === src).map(e => `${netN(e.ip, e.len)}/${e.len}`));
    Object.keys(dist).filter(n => n !== src).forEach(n => {
      st.ifs[n].forEach(i => {
        const len = i.ifn.startsWith('Loop') ? 32 : i.len, net = netN(i.ip, len), k = `${net}/${len}`;
        if (have.has(k)) return;
        const m = dist[n] + i.cost, ex = out.find(r => r.net === net && r.len === len);
        if (ex && ex.metric <= m) return; if (ex) out.splice(out.indexOf(ex), 1);
        out.push({ code:'O', net, len, ad:110, metric:m, nh:first[n].nh, ifn:first[n].egress.ifn, via:n });
      });
      if (defo.includes(n) && !lab.devs[src].routes.some(r => r.net === '0.0.0.0')) { if (!out.some(r => r.len === 0)) out.push({ code:'O*E2', net:0, len:0, ad:110, metric:1, nh:first[n].nh, ifn:first[n].egress.ifn, via:n }); }
    });
    st.routes[src] = out;
  });
  return st;
}

// ---------------------------------------------------------------- NAT + ping
const aclPermit = (D, n, ip) => { const l = D.acl[n]; if (!l) return false; for (const e of l){ const m = (~ip2n(e.wild)) >>> 0; if (((ip2n(ip) & m) >>> 0) === ((ip2n(e.net) & m) >>> 0)) return e.act === 'permit'; } return false; };
function ping(lab, dn, dst, src){
  const eps = endpoints(lab), os = ospfState(lab, eps), D = lab.devs[dn];
  const owns = (n, ip) => eps.some(e => e.node === n && e.ip === ip);
  const canRoute = n => n === 'ISP' || (lab.devs[n] ? lab.devs[n].iprouting : false);
  const natRole = (n, ifn) => lab.devs[n] && lab.devs[n].ifs[ifn] ? lab.devs[n].ifs[ifn].nat : null;
  const r0 = lookup(lab, dn, dst, eps, os);
  if (!owns(dn, dst) && !r0) return { ok:false, ch:'.', src:src || null };
  let srcIp = src;
  if (!srcIp){ if (owns(dn, dst)) srcIp = dst; else { const eg = resolveEgress(lab, dn, r0, eps, os); if (!eg) return { ok:false, ch:'.' }; srcIp = eg.ip; } }
  const walk = (origin, pkt) => {
    let at = origin, inEp = null;
    for (let hop = 0; hop < 16; hop++){
      if (inEp && natRole(at, inEp.ifn) === 'outside'){
        const Dn = lab.devs[at], st = Dn.natRules.find(r => r.type === 'static' && r.global === pkt.dst);
        if (st) pkt.dst = st.local; else { const t = [...lab.nat[at]].reverse().find(t => t.g === pkt.dst); if (t) pkt.dst = t.l; }
      }
      if (owns(at, pkt.dst)) return { at, pkt };
      if (at !== origin && !canRoute(at)) return { fail:'.' };
      const r = lookup(lab, at, pkt.dst, eps, os); if (!r) return { fail: at === origin ? '.' : 'U' };
      const eg = resolveEgress(lab, at, r, eps, os); if (!eg) return { fail:'.' };
      if (inEp && natRole(at, inEp.ifn) === 'inside' && natRole(at, eg.ifn) === 'outside'){
        const Dn = lab.devs[at];
        const st = Dn.natRules.find(x => x.type === 'static' && x.local === pkt.src);
        if (st) pkt.src = st.global;
        else { const pat = Dn.natRules.find(x => x.type === 'list' && aclPermit(Dn, x.acl, pkt.src));
          if (pat){ const gi = eps.find(e => e.node === at && e.ifn === pat.ifn); if (gi){ const id = lab.natId++; lab.nat[at].push({ p:'icmp', g:gi.ip, gp:id, l:pkt.src, o:pkt.dst }); if (lab.nat[at].length > 30) lab.nat[at].shift(); pkt.src = gi.ip; } } }
      }
      const nh = r.nh || pkt.dst;
      let nb = eps.find(e => e.seg === eg.seg && e.ip === nh && !(e.node === at && e.ifn === eg.ifn));
      if (!nb){ // a router answers ARP for its static NAT inside-global addresses (outside interface on this segment)
        nb = eps.find(e => e.seg === eg.seg && e.node !== at && lab.devs[e.node] && natRole(e.node, e.ifn) === 'outside' && lab.devs[e.node].natRules.some(r => r.type === 'static' && r.global === nh));
      }
      if (!nb) return { fail:'.' };
      at = nb.node; inEp = nb;
    }
    return { fail:'.' };
  };
  const there = walk(dn, { src:srcIp, dst });
  if (there.fail) return { ok:false, ch:there.fail, src:srcIp };
  const back = walk(there.at, { src:there.pkt.dst, dst:there.pkt.src });
  if (back.fail || back.at !== dn) return { ok:false, ch:'.', src:srcIp };
  return { ok:true, ch:'!', src:srcIp };
}

// ---------------------------------------------------------------- STP (two switches, one link: roles are easy)
const bmac = dn => MACBASE[dn] + '80';
function stpVlan(lab, v){
  const sws = ['DSW1','ASW1'].filter(s => vlanOk(lab.devs[s], v));
  const bid = s => { const p = lab.devs[s].stp.prio[v] ?? 32768; return { p:p + v, base:p, mac:bmac(s) }; };
  const ports = s => Object.keys(lab.devs[s].ifs).filter(n => lab.devs[s].ifs[n].kind === 'phys' && portInVlan(lab, s, n, v));
  const act = sws.filter(s => ports(s).length);
  const linked = act.length === 2 && ports('DSW1').includes('GigabitEthernet0/1') && ports('ASW1').includes('GigabitEthernet0/1');
  let root = null;
  if (act.length) root = act.reduce((a, b) => { const A = bid(a), B = bid(b); return (A.p < B.p || (A.p === B.p && A.mac < B.mac)) ? a : b; });
  return { act, ports, bid, root, linked };
}

// ---------------------------------------------------------------- logs and state diffs
function stamp(lab){ const d = new Date(lab.clock); const mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]; return `*${mon} ${String(d.getUTCDate()).padStart(2, ' ')} ${String(d.getUTCHours()).padStart(2,'0')}:${String(d.getUTCMinutes()).padStart(2,'0')}:${String(d.getUTCSeconds()).padStart(2,'0')}.${String(d.getUTCMilliseconds()).padStart(3,'0')}: `; }
function snapshotStatus(lab){
  const s = { if:{}, adj:new Set(), nm:{}, mism:new Set() };
  for (const [dn] of DEVS){ const D = lab.devs[dn]; Object.values(D.ifs).forEach(i => { s.if[`${dn}|${i.name}`] = { shut:i.shut, up:physUp(lab, dn, i.name), err:i.err }; }); }
  const eps = endpoints(lab), os = ospfState(lab, eps);
  os.adj.forEach(j => { s.adj.add(`${j.a}|${j.x.ifn}|${os.rid[j.b]}|${j.y.ip}`); s.adj.add(`${j.b}|${j.y.ifn}|${os.rid[j.a]}|${j.x.ip}`); });
  os.mism.forEach(m => { s.mism.add(`${m.a}|${m.x.ifn}|${m.x.area}|${m.y.ip}|${m.y.area}`); s.mism.add(`${m.b}|${m.y.ifn}|${m.y.area}|${m.x.ip}|${m.x.area}`); });
  const op = opMode(lab, 'ASW1', 'GigabitEthernet0/1') === 'trunk' && opMode(lab, 'DSW1', 'GigabitEthernet0/1') === 'trunk' && physUp(lab, 'ASW1', 'GigabitEthernet0/1');
  s.nm = op ? { a:lab.devs.ASW1.ifs['GigabitEthernet0/1'].sw.native, d:lab.devs.DSW1.ifs['GigabitEthernet0/1'].sw.native } : null;
  return s;
}
function log(lab, dn, msg){ lab.clock += 37; lab.logs[dn].push(stamp(lab) + msg); }
function settle(lab){
  // BPDU guard: a port with bpduguard that hears another switch goes err-disabled
  for (const [a, ai, b, bi] of LINKS){
    if (!(lab.devs[a] && lab.devs[b] && isSw(lab.devs[a]) && isSw(lab.devs[b]))) continue;
    [[a, ai, b, bi], [b, bi, a, ai]].forEach(([x, xi, y, yi]) => {
      const i = lab.devs[x].ifs[xi], j = lab.devs[y].ifs[yi];
      if (i.bg && !i.err && !i.shut && !j.shut && !j.err && !j.sw.routed && !i.sw.routed){
        i.err = 'bpduguard';
        log(lab, x, `%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port ${xi} with BPDU Guard enabled. Disabling port.`);
        log(lab, x, `%PM-4-ERR_DISABLE: bpduguard error detected on ${SHORT(xi)}, putting ${SHORT(xi)} in err-disable state`);
      }
    });
  }
  // port security sticky learning
  for (const [dn] of DEVS){ const D = lab.devs[dn]; if (!isSw(D)) continue;
    Object.values(D.ifs).forEach(i => { if (!i.ps.on || !physUp(lab, dn, i.name)) return; const p = peerOf(dn, i.name); if (!p || !HOSTS[p.dev]) return;
      const mac = HOSTS[p.dev].mac; if (!i.ps.macs.some(m => m.mac === mac)) i.ps.macs.push({ mac, vlan:i.sw.access, sticky:i.ps.sticky }); }); }
  const now = snapshotStatus(lab), pv = lab.prev;
  for (const k of Object.keys(now.if)){
    const [dn, ifn] = k.split('|'), a = pv.if[k], b = now.if[k]; if (!a) continue;
    const kind = lab.devs[dn].ifs[ifn].kind;
    if (a.shut !== b.shut && b.shut){ log(lab, dn, `%LINK-5-CHANGED: Interface ${ifn}, changed state to administratively down`); if (a.up) log(lab, dn, `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${ifn}, changed state to down`); continue; }
    if (a.up !== b.up){
      if (kind === 'phys' || kind === 'svi' || kind === 'lo') { if (kind === 'phys') log(lab, dn, `%LINK-3-UPDOWN: Interface ${ifn}, changed state to ${b.up ? 'up' : 'down'}`); else if (b.up && a.shut && !b.shut) log(lab, dn, `%LINK-3-UPDOWN: Interface ${ifn}, changed state to up`); }
      log(lab, dn, `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${ifn}, changed state to ${b.up ? 'up' : 'down'}`);
    }
  }
  now.adj.forEach(k => { if (!pv.adj.has(k)){ const [dn, ifn, r] = k.split('|'); log(lab, dn, `%OSPF-5-ADJCHG: Process ${lab.devs[dn].ospf.pid}, Nbr ${r} on ${ifn} from LOADING to FULL, Loading Done`); } });
  pv.adj.forEach(k => { if (!now.adj.has(k)){ const [dn, ifn, r] = k.split('|'); if (lab.devs[dn].ospf) log(lab, dn, `%OSPF-5-ADJCHG: Process ${lab.devs[dn].ospf.pid}, Nbr ${r} on ${ifn} from FULL to DOWN, Neighbor Down: Interface down or detached`); } });
  now.mism.forEach(k => { if (!pv.mism.has(k)){ const [dn, ifn, myA, ip, a] = k.split('|'); log(lab, dn, `%OSPF-4-ERRRCV: Received invalid packet: mismatched area ID from backbone area must be virtual-link but not found from ${ip}, ${ifn}`.replace('from backbone area must be virtual-link but not found ', +a === 0 || +myA === 0 ? 'from backbone area must be virtual-link but not found ' : '')); } });
  if (now.nm && now.nm.a !== now.nm.d && (!pv.nm || pv.nm.a !== now.nm.a || pv.nm.d !== now.nm.d) && lab.devs.ASW1.cdp && lab.devs.DSW1.cdp){
    log(lab, 'ASW1', `%CDP-4-NATIVE_VLAN_MISMATCH: Native VLAN mismatch discovered on GigabitEthernet0/1 (${now.nm.a}), with ${lab.devs.DSW1.host} GigabitEthernet0/1 (${now.nm.d}).`);
    log(lab, 'DSW1', `%CDP-4-NATIVE_VLAN_MISMATCH: Native VLAN mismatch discovered on GigabitEthernet0/1 (${now.nm.d}), with ${lab.devs.ASW1.host} GigabitEthernet0/1 (${now.nm.a}).`);
  }
  lab.prev = now;
}

// ---------------------------------------------------------------- running configuration
function cfgText(lab, dn, D){
  D = D || lab.devs[dn];
  const sw = isSw(D), L = [];
  const pw = p => D.spe ? `7 ${type7(p)}` : p;
  L.push('!', `version ${MODEL[D.kind].short}`, 'no service pad', 'service timestamps debug datetime msec', 'service timestamps log datetime msec', D.spe ? 'service password-encryption' : 'no service password-encryption', '!', `hostname ${D.host}`, '!', 'boot-start-marker', 'boot-end-marker', '!');
  if (D.en.secret) L.push(`enable secret 9 ${fakeHash(D.en.secret, 'mERr')}`);
  if (D.en.pass) L.push(`enable password ${pw(D.en.pass)}`);
  L.push('!');
  Object.entries(D.users).forEach(([u, x]) => L.push(`username ${u}${x.priv !== undefined && x.priv !== 1 ? ` privilege ${x.priv}` : ''} ${x.type === 'secret' ? `secret 9 ${fakeHash(x.pw, 'k3Jd')}` : `password ${pw(x.pw)}`}`));
  L.push('no aaa new-model');
  if (sw) L.push('system mtu routing 1500');
  if (D.iprouting && sw) L.push('ip routing');
  if (!D.lookup) L.push('no ip domain-lookup');
  if (D.domain) L.push(`ip domain-name ${D.domain}`);
  if (!sw) L.push('ip cef', 'no ipv6 cef');
  if (D.ssh === 2) L.push('ip ssh version 2');
  L.push('!');
  if (sw){
    L.push(`spanning-tree mode ${D.stp.mode}`, 'spanning-tree extend system-id');
    Object.entries(D.stp.prio).sort((a, b) => a[0] - b[0]).forEach(([v, p]) => L.push(`spanning-tree vlan ${v} priority ${p}`));
    L.push('!', 'vlan internal allocation policy ascending', '!');
    Object.keys(D.vlans).map(Number).filter(v => v !== 1).sort((a, b) => a - b).forEach(v => { L.push(`vlan ${v}`); if (D.vlans[v] !== defaultVName(v)) L.push(` name ${D.vlans[v]}`); L.push('!'); });
  }
  const order = n => { const i = D.ifs[n]; return i.kind === 'lo' ? 0 : i.kind === 'phys' || i.kind === 'sub' ? 1 : 2; };
  const names = Object.keys(D.ifs).sort((a, b) => order(a) - order(b) || ifSort(a, b));
  names.forEach(n => {
    const i = D.ifs[n]; L.push(`interface ${n}`);
    if (i.desc) L.push(` description ${i.desc}`);
    if (sw && i.kind === 'phys'){
      if (i.sw.routed) L.push(' no switchport');
      else {
        if (D.kind === 'l3sw' && i.sw.encap !== 'negotiate') L.push(` switchport trunk encapsulation ${i.sw.encap}`);
        if (i.sw.native !== 1) L.push(` switchport trunk native vlan ${i.sw.native}`);
        if (fmtR(i.sw.allowed) !== '1-4094') L.push(` switchport trunk allowed vlan ${fmtR(i.sw.allowed)}`);
        if (i.sw.access !== 1) L.push(` switchport access vlan ${i.sw.access}`);
        if (i.sw.mode === 'access') L.push(' switchport mode access'); else if (i.sw.mode === 'trunk') L.push(' switchport mode trunk'); else if (i.sw.mode === 'desirable') L.push(' switchport mode dynamic desirable');
        if (i.sw.nonego) L.push(' switchport nonegotiate');
        if (i.sw.voice) L.push(` switchport voice vlan ${i.sw.voice}`);
        if (i.ps.max !== 1) L.push(` switchport port-security maximum ${i.ps.max}`);
        if (i.ps.viol !== 'shutdown') L.push(` switchport port-security violation ${i.ps.viol}`);
        if (i.ps.sticky) { L.push(' switchport port-security mac-address sticky'); i.ps.macs.filter(m => m.sticky).forEach(m => L.push(` switchport port-security mac-address sticky ${m.mac}`)); }
        if (i.ps.on) L.push(' switchport port-security');
      }
    }
    if (i.kind === 'sub' && i.dot1q) L.push(` encapsulation dot1Q ${i.dot1q.vid}${i.dot1q.native ? ' native' : ''}`);
    if (!sw || i.kind !== 'phys' || i.sw.routed){ if (i.ip) L.push(` ip address ${i.ip} ${i.mask}`); else if (i.kind !== 'sub' || !i.dot1q) L.push(' no ip address'); }
    if (i.nat) L.push(` ip nat ${i.nat}`);
    if (i.ospf) L.push(` ip ospf ${i.ospf.pid} area ${i.ospf.area}`);
    if (i.cost) L.push(` ip ospf cost ${i.cost}`);
    if (i.pri !== 1) L.push(` ip ospf priority ${i.pri}`);
    if (!i.cdp) L.push(' no cdp enable');
    if (!i.ltx) L.push(' no lldp transmit');
    if (!i.lrx) L.push(' no lldp receive');
    if (i.shut) L.push(' shutdown');
    if (i.kind === 'phys' && !sw) L.push(` duplex ${i.duplex}`, ` speed ${i.speed}`);
    if (i.pf) L.push(' spanning-tree portfast');
    if (i.bg) L.push(' spanning-tree bpduguard enable');
    L.push('!');
  });
  if (D.ospf){
    L.push(`router ospf ${D.ospf.pid}`);
    if (D.ospf.rid) L.push(` router-id ${D.ospf.rid}`);
    if (D.ospf.pdef){ L.push(' passive-interface default'); D.ospf.nopass.forEach(n => L.push(` no passive-interface ${n}`)); }
    else D.ospf.passive.forEach(n => L.push(` passive-interface ${n}`));
    D.ospf.nets.forEach(n => L.push(` network ${n.net} ${n.wild} area ${n.area}`));
    if (D.ospf.defo) L.push(' default-information originate');
    L.push('!');
  }
  if (sw && D.dgw) L.push(`ip default-gateway ${D.dgw}`);
  L.push('ip forward-protocol nd', '!', 'no ip http server', 'no ip http secure-server', '!');
  D.natRules.forEach(r => L.push(r.type === 'static' ? `ip nat inside source static ${r.local} ${r.global}` : `ip nat inside source list ${r.acl} interface ${r.ifn}${r.ovl ? ' overload' : ''}`));
  D.routes.forEach(r => L.push(`ip route ${r.net} ${r.mask} ${[r.ifn, r.nh].filter(Boolean).join(' ')}${r.ad !== 1 ? ' ' + r.ad : ''}`));
  if (D.natRules.length || D.routes.length) L.push('!');
  Object.keys(D.acl).sort((a, b) => a - b).forEach(n => D.acl[n].forEach(e => L.push(`access-list ${n} ${e.act} ${e.wild === '0.0.0.0' ? (e.host ? 'host ' : '') + e.net : e.wild === '255.255.255.255' ? 'any' : `${e.net} ${e.wild}`}`)));
  if (Object.keys(D.acl).length) L.push('!');
  if (D.lldp) L.push('lldp run');
  if (!D.cdp) L.push('no cdp run');
  if (D.banner !== null) L.push(`banner motd ^C${D.banner}^C`);
  L.push('!');
  const line = (name, c, vty) => { L.push(name); if (c.timeout) L.push(` exec-timeout ${c.timeout}`); if (c.pw) L.push(` password ${pw(c.pw)}`); if (c.sync) L.push(' logging synchronous'); if (c.login === 'local') L.push(' login local'); else if (c.login === 'line') L.push(' login'); if (vty && c.transport) L.push(` transport input ${c.transport}`); };
  line('line con 0', D.lines.con, false);
  if (!sw) L.push('line aux 0');
  line(sw ? 'line vty 0 4' : 'line vty 0 4', D.lines.vty, true);
  if (sw) line('line vty 5 15', D.lines.vty, true);
  L.push('!', 'end');
  return L;
}
const defaultVName = v => `VLAN${String(v).padStart(4, '0')}`;
function ifSort(a, b){
  const k = n => { const m = n.match(/^([A-Za-z]+)(\d+)(?:\/(\d+))?(?:\.(\d+))?$/); if (!m) return [n, 0, 0, 0]; const t = { Loopback:0, FastEthernet:1, GigabitEthernet:2, Vlan:3 }[m[1]] ?? 4; return [t, +m[2], +(m[3] || 0), +(m[4] || 0)]; };
  const x = k(a), y = k(b); for (let i = 0; i < 4; i++){ if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; } return 0;
}
const running = (lab, dn) => { const body = cfgText(lab, dn).join('\n'); return `Building configuration...\n\nCurrent configuration : ${body.length + 40} bytes\n${body}`; };
const modified = (lab, dn) => { const D = lab.devs[dn]; const cur = cfgText(lab, dn).join('\n'); const st = D.startup ? cfgText(lab, dn, D.startup).join('\n') : null; return cur !== st; };

// ---------------------------------------------------------------- interface names
const TYPES = [['GigabitEthernet','GigabitEthernet IEEE 802.3z'], ['FastEthernet','FastEthernet IEEE 802.3'], ['Loopback','Loopback interface'], ['Vlan','Catalyst Vlans']];
function parseIf(D, s, create){
  const m = s.match(/^([A-Za-z-]+)\s*(\d+(?:\/\d+)?(?:\.\d+)?)$/); if (!m) return null;
  const t = m[1].toLowerCase();
  const type = TYPES.map(x => x[0]).find(T => T.toLowerCase().startsWith(t) && t.length >= 1 && !(t === 'f' && false));
  if (!type) return null;
  if (type === 'FastEthernet' && D.kind === 'router') return null;
  if (type === 'Vlan' && D.kind === 'router') return null;
  const name = type + m[2];
  if (D.ifs[name]) return name;
  if (!create) return null;
  if (type === 'Loopback' && /^\d+$/.test(m[2]) && +m[2] <= 2147483647) return name;
  if (type === 'Vlan' && /^\d+$/.test(m[2]) && +m[2] >= 1 && +m[2] <= 4094) return name;
  if (m[2].includes('.') && D.kind === 'router'){ const parent = type + m[2].split('.')[0]; if (D.ifs[parent] && D.ifs[parent].kind === 'phys') return name; }
  return null;
}
function expandRange(D, s){
  const out = [];
  for (const part of s.split(',').map(x => x.trim()).filter(Boolean)){
    const m = part.match(/^([A-Za-z-]+)\s*(\d+)\/(\d+)\s*(?:-\s*(\d+))?$/); if (!m) return null;
    const first = parseIf(D, `${m[1]}${m[2]}/${m[3]}`); if (!first) return null;
    const base = first.replace(/\d+$/, ''), hi = m[4] ? +m[4] : +m[3];
    for (let k = +m[3]; k <= hi; k++){ if (!D.ifs[base + k]) return null; out.push(base + k); }
  }
  return out.length ? out : null;
}

// ---------------------------------------------------------------- grammar
const HELP = {
  enable:'Turn on privileged commands', disable:'Turn off privileged commands', exit:'Exit from the EXEC', logout:'Exit from the EXEC', end:'Exit from configure mode',
  configure:'Enter configuration mode', terminal:'Configure from the terminal', show:'Show running system information', ping:'Send echo messages', copy:'Copy from one file to another',
  'running-config':'Current operating configuration', 'startup-config':'Contents of startup configuration', write:'Write running configuration to memory, network, or terminal', memory:'Write to NV memory',
  reload:'Halt and perform a cold restart', erase:'Erase a filesystem', clear:'Reset functions', version:'System hardware and software status', clock:'Display the system clock', history:'Display the session command history',
  ip:'IP information', interface:'Select an interface to configure', interfaces:'Interface status and configuration', brief:'Brief summary of IP status and configuration', route:'IP routing table',
  ospf:'OSPF information', neighbor:'Neighbor list', protocols:'IP routing protocol process parameters and statistics', nat:'IP NAT', translations:'Translation entries', translation:'Clear dynamic translation',
  vlan:'VTP VLAN status', trunk:'Show interface trunk information', status:'Show interface line status', switchport:'Set switching mode characteristics', 'spanning-tree':'Spanning tree subsystem',
  cdp:'CDP information', lldp:'LLDP information', neighbors:'CDP / LLDP neighbor entries', detail:'Show detailed information', 'port-security':'Show secure port information', ssh:'Information on SSH',
  'access-lists':'List access lists', 'mac':'MAC configuration', 'address-table':'MAC forwarding table', hostname:'Set system\'s network name', secret:'Assign the privileged level secret', password:'Assign the password',
  service:'Modify use of network based services', 'password-encryption':'Encrypt system passwords', banner:'Define a login banner', motd:'Set Message of the Day banner', 'domain-lookup':'Enable IP Domain Name System hostname translation',
  'domain-name':'Define the default domain name', domain:'IP DNS Resolver', name:'Define the default domain name / Ascii name of the VLAN', routing:'Enable IP routing', crypto:'Encryption module', key:'Long term key operations', generate:'Generate new keys', rsa:'Generate RSA keys', modulus:'Provide number of modulus bits on the command line',
  username:'Establish User Name Authentication', privilege:'Set user privilege level', version_:'Specify protocol version', line:'Configure a terminal line', console:'Primary terminal line', vty:'Virtual terminal', login:'Enable password checking', local:'Local password checking',
  transport:'Define transport protocols for line', input:'Define which protocols to use when connecting to the terminal server', 'exec-timeout':'Set the EXEC timeout', logging:'Modify message logging facilities', synchronous:'Synchronized message output',
  range:'interface range command', description:'Interface specific description', address:'Set the IP address of an interface', shutdown:'Shutdown the selected interface', mode:'Set trunking mode of the interface', access:'Set access mode characteristics of the interface',
  trunk:'Set trunking characteristics of the interface', native:'Set trunking native characteristics when interface is in trunking mode', allowed:'Set allowed VLAN characteristics when interface is in trunking mode', add:'add VLANs to the current list', remove:'remove VLANs from the current list', all:'all VLANs',
  dynamic:'Set trunking mode to dynamically negotiate access or trunk mode', auto:'Set trunking mode dynamic negotiation parameter to AUTO', desirable:'Set trunking mode dynamic negotiation parameter to DESIRABLE', nonegotiate:'Device will not engage in negotiation protocol on this interface',
  encapsulation:'Set trunking encapsulation when interface is in trunking mode / Set encapsulation type for an interface', dot1q:'Interface uses only 802.1q trunking encapsulation when trunking', dot1Q:'IEEE 802.1Q Virtual LAN', isl:'Interface uses only ISL trunking encapsulation when trunking', negotiate:'Device will negotiate trunking encapsulation with peer on interface',
  voice:'Voice appliance attributes', maximum:'Max secure addresses', violation:'Security violation mode', protect:'Security violation protect mode', restrict:'Security violation restrict mode', 'mac-address':'Secure mac address', sticky:'Configure dynamic secure addresses as sticky',
  portfast:'Portfast options for the interface', bpduguard:'Don\'t accept BPDUs on this interface', priority:'Set the bridge priority for the spanning tree', root:'Configure switch as root', primary:'Configure this switch as primary root for this spanning tree', secondary:'Configure switch as secondary root',
  router:'Enable a routing process', network:'Enable routing on an IP network', area:'Set the OSPF area ID', 'router-id':'router-id for this OSPF process', 'passive-interface':'Suppress routing updates on an interface', default:'Suppress routing updates on all interfaces',
  'default-information':'Control distribution of default information', originate:'Distribute a default route', cost:'Interface cost', inside:'Inside interface for address translation', outside:'Outside interface for address translation', source:'Source address translation',
  list:'Specify access list describing local addresses', overload:'Overload an address translation', static:'Static address translation', 'access-list':'Add an access list entry', permit:'Specify packets to forward', deny:'Specify packets to reject', host:'A single host address', any:'Any source host',
  run:'Enable CDP / LLDP', transmit:'Enable LLDP transmission on interface', receive:'Enable LLDP reception on interface', 'default-gateway':'Specify default gateway (if not routing IP)', do:'To run exec commands in config mode', no:'Negate a command or set its defaults',
  duplex:'Configure duplex operation.', speed:'Configure speed operation.', full:'Force full duplex operation', half:'Force half-duplex operation', ssh_:'Configure ssh options', telnet:'TCP/IP Telnet protocol', none:'No protocols', 'pvst':'Per-Vlan spanning tree mode', 'rapid-pvst':'Per-Vlan rapid spanning tree mode',
  'ip_ssh':'Configure ssh options', id:'VTP VLAN status by VLAN id', section:'Filter a section of output', include:'Include lines that match', begin:'Begin with the line that matches', 'ip_routing':'Enable IP routing', summary:'Summary of port security',
};
const TYP = {
  '<vlan>':['<1-4094>','VLAN ID'], '<vlist>':['WORD','VLAN IDs, e.g. 10,20-30'], '<ip>':['A.B.C.D','IP address'], '<mask>':['A.B.C.D','IP subnet mask'], '<wild>':['A.B.C.D','Wildcard bits'],
  '<word>':['WORD',''], '<line>':['LINE',''], '<intf>':['',''], '<ipnh>':['A.B.C.D','Forwarding router\'s address'], '<ad>':['<1-255>','Distance metric for this route'],
};
const parseNum = (pt, tk) => { const m = pt.match(/^<(\d+)-(\d+)>$/); if (!m || !/^\d+$/.test(tk)) return undefined; const n = +tk; return n >= +m[1] && n <= +m[2] ? n : undefined; };
function typed(pt, tk, D){
  if (pt === '<vlan>') return /^\d+$/.test(tk) && +tk >= 1 && +tk <= 4094 ? +tk : undefined;
  if (pt === '<vlist>') return parseVl(tk) || undefined;
  if (pt === '<ip>' || pt === '<ipnh>') return isIp(tk) ? tk : undefined;
  if (pt === '<mask>') return isIp(tk) ? tk : undefined;
  if (pt === '<wild>') return isIp(tk) ? tk : undefined;
  if (pt === '<word>') return tk;
  if (pt === '<intf>') return parseIf(D, tk, false) || undefined;
  if (pt === '<intfc>') return parseIf(D, tk, true) || undefined;
  if (pt === '<ad>') return parseNum('<1-255>', tk);
  return parseNum(pt, tk);
}
// modes: U user, P priv, C config, I interface, L line, R router ospf, V vlan.  k = kinds (r router, s l2 switch, l l3 switch)
const G = [];
const cmd = (modes, pat, fn, o = {}) => G.push({ modes, pt:pat.split(' ').map(t => t.startsWith('<') ? { ty:t } : { kw:t.split('|') }), fn, ...o });
const isTyped = pt => !!pt.ty;

// ---------------------------------------------------------------- show output builders
function showIpBrief(lab, dn){
  const D = lab.devs[dn];
  let o = 'Interface              IP-Address      OK? Method Status                Protocol\n';
  Object.keys(D.ifs).sort(ifSort).forEach(n => { const i = D.ifs[n], [s, p] = lineState(lab, dn, n);
    if (isSw(D) && i.kind === 'phys' && !i.sw.routed && i.ip) {}
    o += pad(n, 23) + pad(i.ip || 'unassigned', 16) + 'YES ' + pad(i.ip ? 'manual' : 'unset', 7) + pad(s, 22) + p + '\n'; });
  return o.trimEnd();
}
function showIfStatus(lab, dn){
  const D = lab.devs[dn];
  let o = 'Port      Name               Status       Vlan       Duplex  Speed Type\n';
  Object.keys(D.ifs).filter(n => D.ifs[n].kind === 'phys').sort(ifSort).forEach(n => { const i = D.ifs[n], up = physUp(lab, dn, n), m = i.sw.routed ? 'routed' : opMode(lab, dn, n);
    const st = i.err ? 'err-disabled' : i.shut ? 'disabled' : up ? 'connected' : 'notconnect';
    const vl = m === 'routed' ? 'routed' : m === 'trunk' && up ? 'trunk' : String(i.sw.access);
    const gig = n.startsWith('Gig');
    o += pad(SHORT(n), 10) + pad(i.desc.slice(0, 18), 19) + pad(st, 13) + pad(vl, 11) + padL(up ? 'a-full' : 'auto', 6) + ' ' + padL(up ? (gig ? 'a-1000' : 'a-100') : 'auto', 6) + ' ' + (gig ? '10/100/1000BaseTX' : '10/100BaseTX') + '\n'; });
  return o.trimEnd();
}
function showVlan(lab, dn){
  const D = lab.devs[dn];
  let o = 'VLAN Name                             Status    Ports\n---- -------------------------------- --------- -------------------------------\n';
  Object.keys(D.vlans).map(Number).sort((a, b) => a - b).forEach(v => {
    const ports = Object.keys(D.ifs).filter(n => { const i = D.ifs[n]; if (i.kind !== 'phys' || i.sw.routed) return false; if (opMode(lab, dn, n) === 'trunk' && physUp(lab, dn, n)) return false; return i.sw.access === v || i.sw.voice === v; }).sort(ifSort).map(SHORT);
    const lines = []; for (let k = 0; k < ports.length; k += 4) lines.push(ports.slice(k, k + 4).join(', '));
    o += pad(v, 5) + pad(D.vlans[v], 33) + pad('active', 10) + (lines[0] || '') + '\n'; lines.slice(1).forEach(l => o += ' '.repeat(48) + l + '\n');
  });
  return o + '1002 fddi-default                     act/unsup \n1003 token-ring-default               act/unsup \n1004 fddinet-default                  act/unsup \n1005 trnet-default                    act/unsup ';
}
function showTrunk(lab, dn){
  const D = lab.devs[dn], rows = Object.keys(D.ifs).filter(n => D.ifs[n].kind === 'phys' && physUp(lab, dn, n) && !D.ifs[n].sw.routed && opMode(lab, dn, n) === 'trunk').sort(ifSort);
  if (!rows.length) return '';
  const i = n => D.ifs[n].sw, act = n => fmtR(normR(Object.keys(D.vlans).map(Number).filter(v => inR(i(n).allowed, v)).map(v => [v, v])));
  let o = 'Port        Mode             Encapsulation  Status        Native vlan\n';
  rows.forEach(n => o += pad(SHORT(n), 12) + pad(i(n).mode === 'trunk' ? 'on' : i(n).mode === 'desirable' ? 'desirable' : 'auto', 17) + pad(D.kind === 'l3sw' && i(n).encap === 'negotiate' ? 'n-802.1q' : '802.1q', 15) + pad('trunking', 14) + i(n).native + '\n');
  o += '\nPort        Vlans allowed on trunk\n'; rows.forEach(n => o += pad(SHORT(n), 12) + fmtR(i(n).allowed) + '\n');
  o += '\nPort        Vlans allowed and active in management domain\n'; rows.forEach(n => o += pad(SHORT(n), 12) + act(n) + '\n');
  o += '\nPort        Vlans in spanning tree forwarding state and not pruned\n'; rows.forEach(n => o += pad(SHORT(n), 12) + act(n) + '\n');
  return o.trimEnd();
}
function showSwitchport(lab, dn, n){
  const D = lab.devs[dn], i = D.ifs[n];
  if (i.sw.routed) return `Name: ${SHORT(n)}\nSwitchport: Disabled`;
  const om = physUp(lab, dn, n) ? opMode(lab, dn, n) : 'down';
  const adm = { trunk:'trunk', access:'static access', auto:'dynamic auto', desirable:'dynamic desirable' }[i.sw.mode];
  return `Name: ${SHORT(n)}\nSwitchport: Enabled\nAdministrative Mode: ${adm}\nOperational Mode: ${om === 'trunk' ? 'trunk' : om === 'down' ? 'down' : 'static access'}\nAdministrative Trunking Encapsulation: ${D.kind === 'l3sw' ? i.sw.encap : 'dot1q'}\nOperational Trunking Encapsulation: ${om === 'trunk' ? 'dot1q' : 'native'}\nNegotiation of Trunking: ${i.sw.mode === 'access' || i.sw.nonego ? 'Off' : 'On'}\nAccess Mode VLAN: ${i.sw.access} (${D.vlans[i.sw.access] ?? 'Inactive'})\nTrunking Native Mode VLAN: ${i.sw.native} (${D.vlans[i.sw.native] ?? 'Inactive'})\nAdministrative Native VLAN tagging: enabled\nVoice VLAN: ${i.sw.voice ? `${i.sw.voice} (${D.vlans[i.sw.voice] ?? 'Inactive'})` : 'none'}\nAdministrative private-vlan host-association: none\nOperational private-vlan: none\nTrunking VLANs Enabled: ${fmtR(i.sw.allowed) === '1-4094' ? 'ALL' : fmtR(i.sw.allowed)}\nPruning VLANs Enabled: 2-1001\nCapture Mode Disabled\nCapture VLANs Allowed: ALL\n\nProtected: false\nUnknown unicast blocked: disabled\nUnknown multicast blocked: disabled\nAppliance trust: none`;
}
function showIf(lab, dn, n){
  const D = lab.devs[dn], i = D.ifs[n], [s, p] = lineState(lab, dn, n);
  const mac = MACBASE[dn] + (i.kind === 'phys' ? String(Object.keys(D.ifs).indexOf(n) + 1).padStart(2, '0') : '80');
  const hw = i.kind === 'lo' ? 'Loopback' : i.kind === 'svi' ? 'EtherSVI' : n.startsWith('Fast') ? 'Fast Ethernet' : D.kind === 'router' ? 'CN Gigabit Ethernet' : 'Gigabit Ethernet';
  const bw = n.startsWith('Fast') ? 100000 : i.kind === 'lo' ? 8000000 : 1000000;
  let o = `${n} is ${s}, line protocol is ${p}${i.err ? ` (err-disabled)` : ''}${isSw(D) && i.kind === 'phys' && !i.sw.routed && s === 'up' ? ' (connected)' : ''}\n  Hardware is ${hw}${i.kind === 'lo' ? '' : `, address is ${mac} (bia ${mac})`}\n`;
  if (i.desc) o += `  Description: ${i.desc}\n`;
  if (i.ip) o += `  Internet address is ${i.ip}/${maskLen(i.mask)}\n`;
  o += `  MTU ${i.kind === 'lo' ? 1514 : 1500} bytes, BW ${bw} Kbit/sec, DLY ${i.kind === 'lo' ? 5000 : 10} usec,\n     reliability 255/255, txload 1/255, rxload 1/255\n  Encapsulation ${i.kind === 'sub' && i.dot1q ? `802.1Q Virtual LAN, Vlan ID  ${i.dot1q.vid}.` : i.kind === 'lo' ? 'LOOPBACK' : 'ARPA'}, loopback not set\n`;
  if (i.kind === 'phys') o += `  Keepalive set (10 sec)\n  ${s === 'up' ? (n.startsWith('Fast') ? 'Full-duplex, 100Mb/s' : 'Full Duplex, 1Gbps') : 'Auto-duplex, Auto-speed'}, media type is RJ45\n`;
  o += `  Last input 00:00:0${s === 'up' ? 1 : 0}, output 00:00:0${s === 'up' ? 2 : 0}, output hang never\n  Last clearing of "show interface" counters never\n  Input queue: 0/75/0/0 (size/max/drops/flushes); Total output drops: 0\n  5 minute input rate 0 bits/sec, 0 packets/sec\n  5 minute output rate 0 bits/sec, 0 packets/sec`;
  return o;
}
function showRoute(lab, dn){
  const D = lab.devs[dn];
  if (!D.iprouting){ return `Default gateway is ${D.dgw || 'not set'}\n\nHost               Gateway           Last Use    Total Uses  Interface\nICMP redirect cache is empty`; }
  const eps = endpoints(lab), os = ospfState(lab, eps), tb = rtable(lab, dn, eps, os);
  let o = 'Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP\n       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area \n       N1 - OSPF NSSA external type 1, N2 - OSPF NSSA external type 2\n       E1 - OSPF external type 1, E2 - OSPF external type 2\n       i - IS-IS, su - IS-IS summary, L1 - IS-IS level-1, L2 - IS-IS level-2\n       ia - IS-IS inter area, * - candidate default, U - per-user static route\n       o - ODR, P - periodic downloaded static route, H - NHRP, l - LISP\n       + - replicated route, % - next hop override\n\n';
  const def = tb.find(r => r.len === 0);
  o += def ? `Gateway of last resort is ${def.nh || '0.0.0.0'} to network 0.0.0.0\n\n` : 'Gateway of last resort is not set\n\n';
  const cls = n => { const f = n >>> 24; return f < 128 ? 8 : f < 192 ? 16 : 24; };
  const desc = r => { const nm = `${n2ip(r.net)}/${r.len}`; const code = r.code === 'S' && r.len === 0 ? 'S*' : r.code;
    if (r.code === 'C' || r.code === 'L') return [code, `${nm} is directly connected, ${r.ifn}`];
    if (r.code === 'S') return [code, r.nh ? `${nm} [${r.ad}/0] via ${r.nh}${r.st && r.st.ifn ? `, ${r.st.ifn}` : ''}` : `${nm} is directly connected, ${r.ifn}`];
    return [code, `${nm} [110/${r.metric}] via ${r.nh}, 00:0${(r.metric % 5) + 1}:1${r.metric % 10}, ${r.ifn}`]; };
  const groups = {}; tb.filter(r => r.len > 0).forEach(r => { const c = cls(r.net), k = (r.net & lenMask(c)) >>> 0; (groups[k] = groups[k] || { c, rs:[] }).rs.push(r); });
  const lines = [];
  if (def){ const [c, t] = desc(def); lines.push({ k:-1, s:pad(c, 6) + t }); }
  Object.keys(groups).map(Number).sort((a, b) => a - b).forEach(k => {
    const g = groups[k], rs = g.rs.sort((a, b) => a.net - b.net || a.len - b.len);
    if (rs.length === 1 && rs[0].len === g.c){ const [c, t] = desc(rs[0]); lines.push({ k, s:pad(c, 6) + t }); return; }
    const masks = new Set(rs.map(r => r.len));
    lines.push({ k, s:`      ${n2ip(k)}/${masks.size === 1 ? [...masks][0] : g.c} is ${masks.size > 1 ? 'variably ' : ''}subnetted, ${rs.length} subnets${masks.size > 1 ? `, ${masks.size} masks` : ''}` });
    rs.forEach(r => { const [c, t] = desc(r); lines.push({ k, s:pad(c, 9) + t }); });
  });
  return o + lines.map(l => l.s).join('\n');
}
function showOspfNbr(lab, dn){
  const eps = endpoints(lab), os = ospfState(lab, eps);
  let o = '\nNeighbor ID     Pri   State           Dead Time   Address         Interface\n';
  os.adj.filter(j => j.a === dn || j.b === dn).forEach(j => { const me = j.a === dn ? j.x : j.y, nb = j.a === dn ? j.y : j.x, nn = j.a === dn ? j.b : j.a;
    const role = os.role[`${nn}|${nb.ifn}`] || 'DROTHER';
    o += pad(os.rid[nn], 16) + padL(nb.pri, 3) + '   ' + pad(`FULL/${role === 'DROTHER' ? 'DROTHER' : role}`, 16) + pad('00:00:3' + (ip2n(nb.ip) % 9), 12) + pad(nb.ip, 16) + me.ifn + '\n'; });
  return o.trimEnd();
}
function showOspfIfBrief(lab, dn){
  const eps = endpoints(lab), os = ospfState(lab, eps), D = lab.devs[dn]; if (!D.ospf) return '';
  let o = 'Interface    PID   Area            IP Address/Mask    Cost  State Nbrs F/C\n';
  (os.ifs[dn] || []).forEach(i => { const n = os.adj.filter(j => (j.a === dn && j.x.ifn === i.ifn) || (j.b === dn && j.y.ifn === i.ifn)).length;
    const st = i.ifn.startsWith('Loop') ? 'LOOP' : os.role[`${dn}|${i.ifn}`] || (i.passive ? 'DR' : n ? 'DROTHER' : 'DR');
    o += pad(SHORT(i.ifn), 13) + pad(D.ospf.pid, 6) + pad(i.area, 16) + pad(`${i.ip}/${i.len}`, 19) + pad(i.cost, 6) + pad(st, 6) + `${n}/${n}\n`; });
  return o.trimEnd();
}
function showProtocols(lab, dn){
  const D = lab.devs[dn]; if (!D.ospf) return '*** IP Routing is NSF aware ***\n';
  const eps = endpoints(lab), os = ospfState(lab, eps);
  let o = `*** IP Routing is NSF aware ***\n\nRouting Protocol is "ospf ${D.ospf.pid}"\n  Outgoing update filter list for all interfaces is not set\n  Incoming update filter list for all interfaces is not set\n  Router ID ${os.rid[dn] || '0.0.0.0'}\n  Number of areas in this router is ${new Set((os.ifs[dn] || []).map(i => i.area)).size || 0}. ${new Set((os.ifs[dn] || []).map(i => i.area)).size || 0} normal 0 stub 0 nssa\n  Maximum path: 4\n  Routing for Networks:\n`;
  D.ospf.nets.forEach(n => o += `    ${n.net} ${n.wild} area ${n.area}\n`);
  const pas = D.ospf.pdef ? Object.keys(D.ifs).filter(n => !D.ospf.nopass.includes(n)) : D.ospf.passive;
  if (pas.length){ o += '  Passive Interface(s):\n'; pas.forEach(n => o += `    ${n}\n`); }
  o += '  Routing Information Sources:\n    Gateway         Distance      Last Update\n';
  os.adj.filter(j => j.a === dn || j.b === dn).forEach(j => o += `    ${pad(os.rid[j.a === dn ? j.b : j.a], 16)}    110      00:00:12\n`);
  return o + '  Distance: (default is 110)';
}
function showStp(lab, dn, only){
  const D = lab.devs[dn], vl = only ? [only] : Object.keys(D.vlans).map(Number).sort((a, b) => a - b);
  const parts = [];
  vl.forEach(v => {
    const s = stpVlan(lab, v), ports = s.ports(dn); if (!vlanOk(D, v) || !ports.length) return;
    const me = s.bid(dn), isRoot = s.root === dn, other = s.root && s.root !== dn && s.linked ? s.root : null;
    const r = other ? s.bid(other) : me;
    const cost = n => n.startsWith('Fast') ? 19 : 4;
    let o = `VLAN${String(v).padStart(4, '0')}\n  Spanning tree enabled protocol ${D.stp.mode === 'rapid-pvst' ? 'rstp' : 'ieee'}\n  Root ID    Priority    ${r.p}\n             Address     ${r.mac}\n`;
    o += other ? `             Cost        4\n             Port        25 (GigabitEthernet0/1)\n` : '             This bridge is the root\n';
    o += `             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec\n\n  Bridge ID  Priority    ${me.p}  (priority ${me.base} sys-id-ext ${v})\n             Address     ${me.mac}\n             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec\n             Aging Time  300 sec\n\nInterface           Role Sts Cost      Prio.Nbr Type\n------------------- ---- --- --------- -------- --------------------------------\n`;
    ports.sort(ifSort).forEach(n => { const role = other && n === 'GigabitEthernet0/1' ? 'Root' : 'Desg'; o += pad(SHORT(n), 20) + role + ' FWD ' + pad(cost(n), 10) + pad(`128.${ifNum(n)}`, 9) + 'P2p' + (D.ifs[n].pf ? ' Edge' : '') + '\n'; });
    parts.push(o.trimEnd());
  });
  if (!parts.length) return only ? `Spanning tree instance(s) for vlan ${only} does not exist.` : 'No spanning tree instance exists.';
  return parts.join('\n\n');
}
function cdpNbrs(lab, dn, proto){
  const D = lab.devs[dn], out = [];
  if (proto === 'cdp' ? !D.cdp : !D.lldp) return null;
  for (const [ifn, i] of Object.entries(D.ifs)){
    if (i.kind !== 'phys' || !physUp(lab, dn, ifn)) continue;
    if (proto === 'cdp' ? !i.cdp : !i.lrx) continue;
    const p = peerOf(dn, ifn); if (!p) continue;
    const P = lab.devs[p.dev];
    if (P){ const pi = P.ifs[p.ifn]; if (proto === 'cdp' ? (!P.cdp || !pi.cdp) : (!P.lldp || !pi.ltx)) continue;
      out.push({ id:P.host + (P.domain ? '.' + P.domain : ''), name:P.host, local:ifn, port:p.ifn, plat:MODEL[P.kind].cdpPlat, cap:MODEL[P.kind].cap, lcap:P.kind === 'router' ? 'R' : 'B', ip:Object.values(P.ifs).find(x => x.ip && physUp(lab, p.dev, x.name))?.ip, ver:MODEL[P.kind].ver, platF:'cisco ' + MODEL[P.kind].plat });
    } else if (p.dev === 'ISP' && proto === 'cdp'){
      out.push({ id:'ISP', name:'ISP', local:ifn, port:'GigabitEthernet0/0', plat:'CISCO2911', cap:'R B S I', lcap:'R', ip:'203.0.113.1', ver:MODEL.router.ver, platF:'cisco CISCO2911/K9' });
    }
  }
  return out;
}

// ---------------------------------------------------------------- commands
const out = (...a) => a.join('\n');
const curIfs = (t) => t.ctx || [];
function onIfs(x, f){ const msgs = []; curIfs(x.t).forEach(n => { const r = f(x.d.ifs[n], n); if (r) msgs.push(r); }); return msgs.length ? [...new Set(msgs)].join('\n') : ''; }
const L2ONLY = (x, i) => isSw(x.d) && i.kind === 'phys' && !i.sw.routed;

// --- exec
cmd('U', 'enable', x => { const D = x.d; if (D.en.secret || D.en.pass){ x.t.pending = { kind:'enable', tries:0 }; return null; } x.t.mode = 'P'; return ''; });
cmd('P', 'enable', x => '');
cmd('P', 'disable', x => { x.t.mode = 'U'; return ''; });
cmd('UP', 'exit|logout', x => { x.t.mode = 'U'; x.t.off = true; return `\n${x.d.host} con0 is now available\n\n\n\n\n\nPress RETURN to get started.\n`; });
cmd('P', 'configure terminal', x => { x.t.mode = 'C'; return 'Enter configuration commands, one per line.  End with CNTL/Z.'; });
cmd('P', 'copy running-config startup-config', x => { x.t.pending = { kind:'copy' }; return null; });
cmd('P', 'write memory', x => saveCfg(x));
cmd('P', 'write', x => saveCfg(x));
cmd('P', 'erase startup-config', x => { x.t.pending = { kind:'erase' }; return null; });
cmd('P', 'reload', x => { x.t.pending = modified(x.lab, x.dn) ? { kind:'reloadSave' } : { kind:'reload' }; return null; });
cmd('P', 'clear ip nat translation *', x => { x.lab.nat[x.dn] = []; return ''; }, { k:'r' });
cmd('UP', 'ping <ip>', x => doPing(x, x.v[1], null));
cmd('UP', 'ping <ip> source <intf>', x => { const i = x.d.ifs[x.v[3]]; return doPing(x, x.v[1], i && i.ip ? i.ip : 'BAD:' + x.v[3]); });
cmd('UP', 'ping <ip> source <ip>', x => doPing(x, x.v[1], x.v[3]));
function saveCfg(x){ x.d.startup = clone(Object.fromEntries(Object.entries(x.d).filter(([k]) => k !== 'startup'))); return 'Building configuration...\n[OK]'; }
function doPing(x, dst, src){
  const { lab, dn, d } = x;
  if (src && src.startsWith('BAD:')) return `% Invalid source interface - IP not enabled or interface is down`;
  if (src && !Object.values(d.ifs).some(i => i.ip === src)) return `% Invalid source address- IP address not on any of our up interfaces`;
  const r = ping(lab, dn, dst, src);
  lab.pings.push({ dn, dst, src:r.src, ok:r.ok });
  const key = `${dn}>${dst}`, first = r.ok && !lab.arp[key] && dst !== r.src; if (r.ok) lab.arp[key] = true;
  const marks = r.ok ? (first ? '.!!!!' : '!!!!!') : (r.ch === 'U' ? 'U.U.U' : '.....');
  const n = (marks.match(/!/g) || []).length;
  return `Type escape sequence to abort.\nSending 5, 100-byte ICMP Echos to ${dst}, timeout is 2 seconds:${src ? `\nPacket sent with a source address of ${src} ` : ''}\n${marks}\nSuccess rate is ${n * 20} percent (${n}/5)${n ? `, round-trip min/avg/max = 1/1/${first ? 4 : 2} ms` : ''}`;
}

// --- show
const SH = (pat, fn, o) => cmd('UP', 'show ' + pat, fn, o);
SH('running-config', x => x.t.mode === 'U' ? '%ERR' : running(x.lab, x.dn));
SH('running-config interface <intf>', x => { const all = cfgText(x.lab, x.dn); const s = all.indexOf(`interface ${x.v[3]}`); let e = s + 1; while (e < all.length && all[e].startsWith(' ')) e++; return `Building configuration...\n\nCurrent configuration : 120 bytes\n!\n${all.slice(s, e).join('\n')}\nend`; });
SH('startup-config', x => x.d.startup ? `Using ${cfgText(x.lab, x.dn, x.d.startup).join('\n').length} out of 262136 bytes\n` + cfgText(x.lab, x.dn, x.d.startup).join('\n') : 'startup-config is not present');
SH('version', x => { const M = MODEL[x.d.kind]; return `${M.ver}\nTechnical Support: http://www.cisco.com/techsupport\nCopyright (c) 1986-2020 by Cisco Systems, Inc.\nCompiled Mon 21-Sep-20 05:13 by prod_rel_team\n\nROM: Bootstrap program is ${x.d.kind === 'router' ? 'C2900 boot loader' : 'C3560 boot loader'}\n\n${x.d.host} uptime is 1 hour, ${12 + x.lab.pings.length % 40} minutes\nSystem returned to ROM by power-on\nSystem image file is "${M.img}"\n\ncisco ${M.plat} (revision 1.0) with ${x.d.kind === 'router' ? '491520K/32768K' : '131072K'} bytes of memory.\n${x.d.kind === 'router' ? '3 Gigabit Ethernet interfaces' : '24 FastEthernet interfaces\n2 Gigabit Ethernet interfaces'}\n${x.d.kind === 'router' ? '255K bytes of non-volatile configuration memory.' : '512K bytes of flash-simulated non-volatile configuration memory.'}\n\nConfiguration register is 0xF`.replace('0xF', '0x2102'); });
SH('clock', x => { const d = new Date(x.lab.clock); return `*${String(d.getUTCHours()).padStart(2,'0')}:${String(d.getUTCMinutes()).padStart(2,'0')}:${String(d.getUTCSeconds()).padStart(2,'0')}.${String(d.getUTCMilliseconds()).padStart(3,'0')} UTC ${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getUTCDay()]} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]} ${d.getUTCDate()} ${d.getUTCFullYear()}`; });
SH('history', x => x.t.hist.slice(-10).map(h => '  ' + h).join('\n'));
SH('ip interface brief', x => showIpBrief(x.lab, x.dn));
SH('interfaces', x => Object.keys(x.d.ifs).sort(ifSort).map(n => showIf(x.lab, x.dn, n)).join('\n'));
SH('interfaces <intf>', x => showIf(x.lab, x.dn, x.v[2]));
SH('interfaces status', x => showIfStatus(x.lab, x.dn), { k:'sl' });
SH('interfaces trunk', x => showTrunk(x.lab, x.dn), { k:'sl' });
SH('interfaces <intf> switchport', x => x.d.ifs[x.v[2]].kind !== 'phys' ? '%ERR' : showSwitchport(x.lab, x.dn, x.v[2]), { k:'sl' });
SH('vlan brief', x => showVlan(x.lab, x.dn), { k:'sl' });
SH('vlan', x => showVlan(x.lab, x.dn), { k:'sl' });
SH('ip route', x => showRoute(x.lab, x.dn));
SH('ip route ospf|static|connected', x => { const full = showRoute(x.lab, x.dn); if (!x.d.iprouting) return full; const k = x.v[3] === 'ospf' ? /^O/ : x.v[3] === 'static' ? /^S/ : /^[CL] /;
  const [head, body] = full.split(/\n\n(?=Gateway)/); const ls = body.split('\n'), outL = [ls[0], ''];
  for (let i = 2; i < ls.length; i++){ if (/^\s{6}\d/.test(ls[i])){ const kids = []; let j = i + 1; while (j < ls.length && /^\S+\s{2,}/.test(ls[j]) && ls[j].startsWith(ls[j].trimStart()) && /^.{9}\d/.test(ls[j])) { if (k.test(ls[j])) kids.push(ls[j]); j++; } if (kids.length) outL.push(ls[i], ...kids); i = j - 1; } else if (k.test(ls[i])) outL.push(ls[i]); }
  return head + '\n\n' + outL.join('\n'); }, { k:'rl' });
SH('ip ospf neighbor', x => x.d.ospf ? showOspfNbr(x.lab, x.dn) : '', { k:'rl' });
SH('ip ospf interface brief', x => showOspfIfBrief(x.lab, x.dn), { k:'rl' });
SH('ip protocols', x => showProtocols(x.lab, x.dn), { k:'rl' });
SH('spanning-tree', x => showStp(x.lab, x.dn, null), { k:'sl' });
SH('spanning-tree vlan <vlan>', x => showStp(x.lab, x.dn, x.v[3]), { k:'sl' });
SH('cdp neighbors', x => { const n = cdpNbrs(x.lab, x.dn, 'cdp'); if (!n) return '% CDP is not enabled';
  let o = 'Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge\n                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone,\n                  D - Remote, C - CVTA, M - Two-port Mac Relay\n\nDevice ID        Local Intrfce     Holdtme    Capability  Platform  Port ID\n';
  n.forEach(e => o += pad(e.id, 17) + pad(SHORT(e.local).replace(/^(\w\w)/, '$1 ').replace('Gi ', 'Gig ').replace('Fa ', 'Fas '), 18) + pad(150 + (e.local.length % 30), 11) + pad(e.cap, 12) + pad(e.plat, 10) + SHORT(e.port).replace(/^(\w\w)/, '$1 ').replace('Gi ', 'Gig ').replace('Fa ', 'Fas ') + '\n');
  return o + `\nTotal cdp entries displayed : ${n.length}`; });
SH('cdp neighbors detail', x => { const n = cdpNbrs(x.lab, x.dn, 'cdp'); if (!n) return '% CDP is not enabled';
  return n.map(e => `-------------------------\nDevice ID: ${e.id}\nEntry address(es): \n  IP address: ${e.ip || 'none'}\nPlatform: ${e.platF},  Capabilities: ${e.cap.replace(/R/, 'Router').replace(/ B/, ' Source-Route-Bridge').replace(/S/, 'Switch').replace(/ I$/, ' IGMP')} \nInterface: ${e.local},  Port ID (outgoing port): ${e.port}\nHoldtime : 1${50 + e.local.length % 30} sec\n\nVersion :\n${e.ver}\n\nadvertisement version: 2\nDuplex: full\n`).join('\n') + `\n\nTotal cdp entries displayed : ${n.length}`; });
SH('lldp neighbors', x => { const n = cdpNbrs(x.lab, x.dn, 'lldp'); if (!n) return '% LLDP is not enabled';
  let o = 'Capability codes:\n    (R) Router, (B) Bridge, (T) Telephone, (C) DOCSIS Cable Device\n    (W) WLAN Access Point, (P) Repeater, (S) Station, (O) Other\n\nDevice ID           Local Intf     Hold-time  Capability      Port ID\n';
  n.forEach(e => o += pad(e.name, 20) + pad(SHORT(e.local), 15) + pad(120, 11) + pad(e.lcap, 16) + SHORT(e.port) + '\n'); return o + `\nTotal entries displayed: ${n.length}`; });
SH('ip nat translations', x => { const t = x.lab.nat[x.dn] || [], st = x.d.natRules.filter(r => r.type === 'static'); if (!t.length && !st.length) return '';
  let o = 'Pro  Inside global         Inside local          Outside local         Outside global\n';
  t.forEach(e => o += pad(e.p, 5) + pad(`${e.g}:${e.gp}`, 22) + pad(`${e.l}:${e.gp}`, 22) + pad(`${e.o}:${e.gp}`, 22) + `${e.o}:${e.gp}\n`);
  st.forEach(r => o += pad('---', 5) + pad(r.global, 22) + pad(r.local, 22) + pad('---', 22) + '---\n');
  return o.trimEnd(); }, { k:'r' });
SH('access-lists', x => Object.keys(x.d.acl).sort((a, b) => a - b).map(n => `Standard IP access list ${n}\n` + x.d.acl[n].map((e, k) => `    ${(k + 1) * 10} ${e.act} ${e.wild === '0.0.0.0' ? e.net : e.wild === '255.255.255.255' ? 'any' : `${e.net}, wildcard bits ${e.wild}`}`).join('\n')).join('\n'));
SH('port-security', x => { let o = 'Secure Port  MaxSecureAddr  CurrentAddr  SecurityViolation  Security Action\n                (Count)       (Count)          (Count)\n---------------------------------------------------------------------------\n';
  Object.values(x.d.ifs).filter(i => i.ps.on).sort((a, b) => ifSort(a.name, b.name)).forEach(i => o += padL(SHORT(i.name), 11) + padL(i.ps.max, 15) + padL(i.ps.macs.length, 13) + padL(i.ps.vio, 19) + padL(i.ps.viol[0].toUpperCase() + i.ps.viol.slice(1), 17) + '\n');
  return o + '---------------------------------------------------------------------------\nTotal Addresses in System (excluding one mac per port)     : 0\nMax Addresses limit in System (excluding one mac per port) : 4096'; }, { k:'sl' });
SH('port-security interface <intf>', x => { const i = x.d.ifs[x.v[3]], p = i.ps, up = physUp(x.lab, x.dn, i.name);
  const last = p.macs[p.macs.length - 1];
  return `Port Security              : ${p.on ? 'Enabled' : 'Disabled'}\nPort Status                : ${!p.on ? 'Secure-down' : i.err ? 'Secure-shutdown' : up ? 'Secure-up' : 'Secure-down'}\nViolation Mode             : ${p.viol[0].toUpperCase() + p.viol.slice(1)}\nAging Time                 : 0 mins\nAging Type                 : Absolute\nSecureStatic Address Aging : Disabled\nMaximum MAC Addresses      : ${p.max}\nTotal MAC Addresses        : ${p.macs.length}\nConfigured MAC Addresses   : 0\nSticky MAC Addresses       : ${p.macs.filter(m => m.sticky).length}\nLast Source Address:Vlan   : ${last ? `${last.mac}:${last.vlan}` : '0000.0000.0000:0'}\nSecurity Violation Count   : ${p.vio}`; }, { k:'sl' });
SH('ip ssh', x => { const on = x.d.rsa >= 768 && x.d.domain && x.d.host !== 'Router' && x.d.host !== 'Switch';
  return on ? `SSH Enabled - version ${x.d.ssh === 2 ? '2.0' : '1.99'}\nAuthentication methods:publickey,keyboard-interactive,password\nAuthentication timeout: 120 secs; Authentication retries: 3\nMinimum expected Diffie Hellman key size : 1024 bits\nIOS Keys in SECSH format(ssh-rsa, base64 encoded): ${x.d.host}.${x.d.domain}` : `SSH Disabled - version 1.99\n%Please create RSA keys to enable SSH (and of atleast 768 bits for SSH v2).`; });
SH('mac address-table', x => { let o = '          Mac Address Table\n-------------------------------------------\n\nVlan    Mac Address       Type        Ports\n----    -----------       --------    -----\n';
  Object.keys(x.d.ifs).filter(n => x.d.ifs[n].kind === 'phys' && physUp(x.lab, x.dn, n) && !x.d.ifs[n].sw.routed).forEach(n => { const p = peerOf(x.dn, n); const i = x.d.ifs[n]; const v = opMode(x.lab, x.dn, n) === 'trunk' ? i.sw.native : i.sw.access; if (!vlanOk(x.d, v)) return;
    const mac = HOSTS[p.dev] ? HOSTS[p.dev].mac : p.dev === 'ISP' ? '00a1.b2c3.9901' : (MACBASE[p.dev] || '0000.0000.00') + String(Object.keys(x.lab.devs[p.dev]?.ifs || {}).indexOf(p.ifn) + 1).padStart(2, '0');
    o += pad(` ${v}`, 8) + pad(mac, 18) + pad(x.d.ifs[n].ps.macs.some(m => m.sticky && m.mac === mac) ? 'STATIC' : 'DYNAMIC', 12) + SHORT(n) + '\n'; });
  return o + `Total Mac Addresses for this criterion: ${o.split('\n').length - 7}`; }, { k:'sl' });

// --- global config
const C = (pat, fn, o) => cmd('C', pat, fn, o);
C('hostname <word>', x => { if (x.neg){ x.d.host = isSw(x.d) ? 'Switch' : 'Router'; return ''; } if (!/^[A-Za-z]/.test(x.v[1])) return '% Hostname contains one or more illegal characters.'; x.d.host = x.v[1]; return ''; });
C('enable secret <line>', x => { if (x.neg){ x.d.en.secret = null; return ''; } x.d.en.secret = x.v[2].replace(/^[059]\s+/, ''); return ''; });
C('enable secret', x => x.neg ? (x.d.en.secret = null, '') : '%INC', { nopre:true });
C('enable password <line>', x => { if (x.neg){ x.d.en.pass = null; return ''; } x.d.en.pass = x.v[2]; return x.d.en.secret ? '% The enable password you have chosen is the same as your enable secret.\nThis is not recommended.  Re-enter the enable password.'.slice(0, 0) : ''; });
C('service password-encryption', x => { x.d.spe = !x.neg; return ''; });
C('banner motd <line>', x => { if (x.neg){ x.d.banner = null; return ''; } const s = x.v[2].trim(), dl = s[0], e = s.indexOf(dl, 1); x.d.banner = e > 0 ? s.slice(1, e) : s.slice(1); return ''; });
C('ip domain-lookup', x => { x.d.lookup = !x.neg; return ''; });
C('ip domain-name <word>', x => { x.d.domain = x.neg ? null : x.v[2]; return ''; });
C('ip domain name <word>', x => { x.d.domain = x.neg ? null : x.v[3]; return ''; });
C('ip routing', x => { x.d.iprouting = !x.neg; return ''; }, { k:'rl' });
C('ip default-gateway <ip>', x => { x.d.dgw = x.neg ? null : x.v[2]; return ''; }, { k:'sl' });
const addRoute = (x, net, mask, nh, ifn, ad) => {
  if (!okMask(mask)) return '%Inconsistent address and mask';
  if (((ip2n(net) & ip2n(mask)) >>> 0) !== ip2n(net)) return '%Inconsistent address and mask';
  const same = r => r.net === net && r.mask === mask && (r.nh || null) === (nh || null) && (r.ifn || null) === (ifn || null);
  if (x.neg){ const i = x.d.routes.findIndex(r => r.net === net && r.mask === mask && (!nh || r.nh === nh) && (!ifn || r.ifn === ifn)); if (i >= 0) x.d.routes.splice(i, 1); else return '%No matching route to delete'; return ''; }
  const ex = x.d.routes.find(same); if (ex) ex.ad = ad; else x.d.routes.push({ net, mask, nh:nh || null, ifn:ifn || null, ad }); return '';
};
C('ip route <ip> <mask> <ipnh>', x => addRoute(x, x.v[2], x.v[3], x.v[4], null, 1), { k:'rl' });
C('ip route <ip> <mask> <ipnh> <ad>', x => addRoute(x, x.v[2], x.v[3], x.v[4], null, x.v[5]), { k:'rl' });
C('ip route <ip> <mask> <intf>', x => addRoute(x, x.v[2], x.v[3], null, x.v[4], 1), { k:'rl' });
C('ip route <ip> <mask> <intf> <ipnh>', x => addRoute(x, x.v[2], x.v[3], x.v[5], x.v[4], 1), { k:'rl' });
C('ip ssh version <1-2>', x => { x.d.ssh = x.neg ? null : x.v[3]; return ''; });
C('ip nat inside source list <1-199> interface <intf> overload', x => natList(x, x.v[5], x.v[7], true), { k:'r' });
C('ip nat inside source list <1-199> interface <intf>', x => natList(x, x.v[5], x.v[7], false), { k:'r' });
C('ip nat inside source static <ip> <ip>', x => { const D = x.d; D.natRules = D.natRules.filter(r => !(r.type === 'static' && r.local === x.v[5])); if (!x.neg) D.natRules.push({ type:'static', local:x.v[5], global:x.v[6] }); return ''; }, { k:'r' });
function natList(x, acl, ifn, ovl){ const D = x.d; D.natRules = D.natRules.filter(r => !(r.type === 'list' && r.acl === acl)); if (!x.neg) D.natRules.push({ type:'list', acl, ifn, ovl }); return ''; }
const aclAdd = (x, act, net, wild, host) => { const D = x.d, n = x.v[1];
  if (x.neg){ delete D.acl[n]; return ''; }
  if (wild !== '255.255.255.255' && ((ip2n(net) & ~ip2n(wild)) >>> 0) !== ip2n(net)){ net = n2ip((ip2n(net) & ~ip2n(wild)) >>> 0); }
  (D.acl[n] = D.acl[n] || []).push({ act, net, wild, host }); return ''; };
C('access-list <1-99> permit|deny <ip> <wild>', x => aclAdd(x, x.v[2], x.v[3], x.v[4]));
C('access-list <1-99> permit|deny <ip>', x => aclAdd(x, x.v[2], x.v[3], '0.0.0.0'));
C('access-list <1-99> permit|deny host <ip>', x => aclAdd(x, x.v[2], x.v[4], '0.0.0.0', true));
C('access-list <1-99> permit|deny any', x => aclAdd(x, x.v[2], '0.0.0.0', '255.255.255.255'));
C('access-list <1-99>', x => x.neg ? (delete x.d.acl[x.v[1]], '') : '%INC', { nopre:true });
const genKey = (x, bits) => {
  if (x.d.host === 'Router' || x.d.host === 'Switch') return '% Please define a hostname other than Router.'.replace('Router', isSw(x.d) ? 'Switch' : 'Router');
  if (!x.d.domain) return '% Please define a domain-name first.';
  x.d.rsa = bits;
  return `The name for the keys will be: ${x.d.host}.${x.d.domain}\n\n% The key modulus size is ${bits} bits\n% Generating ${bits} bit RSA keys, keys will be non-exportable...\n[OK] (elapsed time was 1 seconds)\n\n${stamp(x.lab)}%SSH-5-ENABLED: SSH 1.99 has been enabled`;
};
C('crypto key generate rsa', x => { if (x.d.host === 'Router' || x.d.host === 'Switch' || !x.d.domain) return genKey(x, 0); x.t.pending = { kind:'rsa' }; return `The name for the keys will be: ${x.d.host}.${x.d.domain}\nChoose the size of the key modulus in the range of 360 to 4096 for your\n  General Purpose Keys. Choosing a key modulus greater than 512 may take\n  a few minutes.\n`; });
C('crypto key generate rsa modulus <360-4096>', x => genKey(x, x.v[5]));
C('crypto key generate rsa general-keys modulus <360-4096>', x => genKey(x, x.v[6]));
C('username <word> secret <line>', x => { x.d.users[x.v[1]] = { type:'secret', pw:x.v[3].replace(/^[059]\s+/, ''), priv:1 }; return ''; });
C('username <word> privilege <0-15> secret <line>', x => { x.d.users[x.v[1]] = { type:'secret', pw:x.v[5], priv:x.v[3] }; return ''; });
C('username <word> password <line>', x => { x.d.users[x.v[1]] = { type:'password', pw:x.v[3], priv:1 }; return ''; });
C('username <word> privilege <0-15> password <line>', x => { x.d.users[x.v[1]] = { type:'password', pw:x.v[5], priv:x.v[3] }; return ''; });
C('username <word>', x => x.neg ? (delete x.d.users[x.v[1]], '') : '%INC', { nopre:true });
C('line console 0', x => { x.t.mode = 'L'; x.t.ctx = 'con'; return ''; });
C('line vty <0-15> <0-15>', x => { x.t.mode = 'L'; x.t.ctx = 'vty'; return ''; });
C('line vty <0-15>', x => { x.t.mode = 'L'; x.t.ctx = 'vty'; return ''; });
C('interface <intfc>', x => enterIf(x, [x.v[1]]));
C('interface range <line>', x => { const l = expandRange(x.d, x.v[2]); if (!l) return '% Command rejected: Bad interface range command'; return enterIf(x, l, true); });
function enterIf(x, list, range){
  const D = x.d;
  if (x.neg){ list.forEach(n => { const i = D.ifs[n]; if (i && i.kind !== 'phys' && n !== 'Vlan1') delete D.ifs[n]; }); return ''; }
  list.forEach(n => { if (!D.ifs[n]){ const kind = n.startsWith('Loop') ? 'lo' : n.startsWith('Vlan') ? 'svi' : 'sub'; D.ifs[n] = mkIf(n, kind, D); D.ifs[n].shut = false; } });
  x.t.mode = 'I'; x.t.ctx = list; x.t.range = !!range; return '';
}
C('vlan <vlist>', x => { const D = x.d, vs = []; x.v[1].forEach(([a, b]) => { for (let v = a; v <= b; v++) vs.push(v); });
  if (vs.some(v => v >= 1002 && v <= 1005) || vs.includes(1)) return x.neg ? `%Default VLAN ${vs.includes(1) ? 1 : vs.find(v => v >= 1002)} may not be deleted.` : '';
  if (x.neg){ vs.forEach(v => delete D.vlans[v]); return ''; }
  vs.forEach(v => { if (!D.vlans[v]) D.vlans[v] = defaultVName(v); }); x.t.mode = 'V'; x.t.ctx = vs; return ''; }, { k:'sl' });
C('router ospf <1-65535>', x => { const D = x.d;
  if (x.neg){ D.ospf = null; return ''; }
  if (isSw(D) && !D.iprouting) return '% IP routing not enabled';
  if (D.ospf && D.ospf.pid !== x.v[2]) return `% OSPF process ${D.ospf.pid} already running in this simulator (use one process)`;
  if (!D.ospf) D.ospf = { pid:x.v[2], rid:null, nets:[], passive:[], pdef:false, nopass:[], defo:false };
  x.t.mode = 'R'; return ''; }, { k:'rl' });
C('spanning-tree mode pvst|rapid-pvst', x => { x.d.stp.mode = x.neg ? 'pvst' : x.v[2]; return ''; }, { k:'sl' });
const stpPrio = (x, vl, p) => { vl.forEach(([a, b]) => { for (let v = a; v <= b; v++){ if (x.neg || p === null) delete x.d.stp.prio[v]; else x.d.stp.prio[v] = p; } }); return ''; };
C('spanning-tree vlan <vlist> priority <0-61440>', x => { if (!x.neg && x.v[4] % 4096) return '% Bridge Priority must be in increments of 4096.\n% Allowed values are: \n  0     4096  8192  12288 16384 20480 24576 28672\n  32768 36864 40960 45056 49152 53248 57344 61440'; return stpPrio(x, x.v[2], x.v[4]); }, { k:'sl' });
C('spanning-tree vlan <vlist> root primary', x => stpPrio(x, x.v[2], x.neg ? null : 24576), { k:'sl' });
C('spanning-tree vlan <vlist> root secondary', x => stpPrio(x, x.v[2], x.neg ? null : 28672), { k:'sl' });
C('spanning-tree vlan <vlist>', x => x.neg ? stpPrio(x, x.v[2], null) : '%INC', { k:'sl', nopre:true });
C('cdp run', x => { x.d.cdp = !x.neg; return ''; });
C('lldp run', x => { x.d.lldp = !x.neg; return ''; });

// --- interface
const I = (pat, fn, o) => cmd('I', pat, fn, o);
I('description <line>', x => onIfs(x, i => { i.desc = x.neg ? '' : x.v[1]; }));
I('ip address <ip> <mask>', x => onIfs(x, (i, n) => {
  if (L2ONLY(x, i)) return x.d.kind === 'l3sw' ? '% IP addresses may not be configured on L2 links.' : '%ERR';
  if (x.neg){ i.ip = null; i.mask = null; return; }
  if (!okMask(x.v[3])) return '% Bad mask 0x' + ip2n(x.v[3]).toString(16).toUpperCase() + ` for address ${x.v[2]}`;
  const len = maskLen(x.v[3]), host = ip2n(x.v[2]) & ~lenMask(len);
  if (len < 31 && (host === 0 || ((host + 1) & ~lenMask(len)) >>> 0 === 0 && host !== 0 && ((ip2n(x.v[2]) | lenMask(len)) >>> 0) === 0xFFFFFFFF)) return `Bad mask /${len} for address ${x.v[2]}`;
  const clash = Object.values(x.d.ifs).find(j => j !== i && j.ip && netN(j.ip, maskLen(j.mask)) === netN(x.v[2], Math.min(len, maskLen(j.mask))));
  if (clash) return `% ${netN(x.v[2], len) === netN(clash.ip, maskLen(clash.mask)) ? n2ip(netN(x.v[2], len)) : x.v[2]} overlaps with ${clash.name}`;
  if (i.kind === 'sub' && !i.dot1q) return '% Configuring IP routing on a LAN subinterface is only allowed if that\nsubinterface is already configured as part of an IEEE 802.10, IEEE 802.1Q,\nor ISL vLAN.';
  i.ip = x.v[2]; i.mask = x.v[3]; }));
I('ip address', x => x.neg ? onIfs(x, i => { i.ip = null; i.mask = null; }) : '%INC', { nopre:true });
I('shutdown', x => onIfs(x, i => { i.shut = !x.neg; if (x.neg) i.err = null; }));
I('switchport mode access|trunk', x => onIfs(x, (i, n) => {
  if (!L2ONLY(x, i)) return '%ERR';
  if (x.neg){ i.sw.mode = 'auto'; return; }
  if (x.v[2] === 'trunk' && x.d.kind === 'l3sw' && i.sw.encap === 'negotiate') return 'Command rejected: An interface whose trunk encapsulation is "Auto" can not be configured to "trunk" mode.';
  i.sw.mode = x.v[2]; if (x.v[2] === 'access') i.sw.nonego = false; }), { k:'sl' });
I('switchport mode dynamic auto|desirable', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.sw.mode = x.v[3]; i.sw.nonego = false; }), { k:'sl' });
I('switchport access vlan <vlan>', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; if (x.neg){ i.sw.access = 1; return; } i.sw.access = x.v[3];
  if (!x.d.vlans[x.v[3]]){ x.d.vlans[x.v[3]] = defaultVName(x.v[3]); return `% Access VLAN does not exist. Creating vlan ${x.v[3]}`; } }), { k:'sl' });
I('switchport access vlan', x => x.neg ? onIfs(x, i => { i.sw.access = 1; }) : '%INC', { k:'sl', nopre:true });
I('switchport voice vlan <vlan>', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.sw.voice = x.neg ? null : x.v[3]; if (!x.neg && !x.d.vlans[x.v[3]]){ x.d.vlans[x.v[3]] = defaultVName(x.v[3]); return `% Voice VLAN does not exist. Creating vlan ${x.v[3]}`; } }), { k:'sl' });
I('switchport voice vlan', x => x.neg ? onIfs(x, i => { i.sw.voice = null; }) : '%INC', { k:'sl', nopre:true });
I('switchport trunk encapsulation dot1q|isl|negotiate', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.sw.encap = x.neg ? 'negotiate' : x.v[3]; }), { k:'l' });
I('switchport trunk native vlan <vlan>', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.sw.native = x.neg ? 1 : x.v[4]; }), { k:'sl' });
I('switchport trunk native vlan', x => x.neg ? onIfs(x, i => { i.sw.native = 1; }) : '%INC', { k:'sl', nopre:true });
I('switchport trunk allowed vlan <vlist>', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.sw.allowed = x.neg ? clone(ALL) : x.v[4]; }), { k:'sl' });
I('switchport trunk allowed vlan add <vlist>', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.sw.allowed = normR([...i.sw.allowed, ...x.v[5]]); }), { k:'sl' });
I('switchport trunk allowed vlan remove <vlist>', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.sw.allowed = subR(i.sw.allowed, x.v[5]); }), { k:'sl' });
I('switchport trunk allowed vlan except <vlist>', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.sw.allowed = subR(ALL, x.v[5]); }), { k:'sl' });
I('switchport trunk allowed vlan all|none', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.sw.allowed = x.v[4] === 'all' ? clone(ALL) : []; }), { k:'sl' });
I('switchport trunk allowed vlan', x => x.neg ? onIfs(x, i => { i.sw.allowed = clone(ALL); }) : '%INC', { k:'sl', nopre:true });
I('switchport nonegotiate', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; if (!x.neg && i.sw.mode !== 'trunk' && i.sw.mode !== 'access') return 'Command rejected: Conflict between \'nonegotiate\' and \'dynamic\' status.'; i.sw.nonego = !x.neg; }), { k:'sl' });
I('switchport', x => onIfs(x, i => { if (i.kind !== 'phys') return '%ERR'; i.sw.routed = !!x.neg; if (x.neg){ i.ps.on = false; } else { i.ip = null; i.mask = null; } }), { k:'l' });
I('switchport port-security', x => onIfs(x, (i, n) => { if (!L2ONLY(x, i)) return '%ERR'; if (!x.neg && i.sw.mode !== 'access' && i.sw.mode !== 'trunk') return `Command rejected: ${n} is a dynamic port.`; i.ps.on = !x.neg; if (x.neg) i.ps.macs = i.ps.macs.filter(m => m.sticky); }), { k:'sl' });
I('switchport port-security maximum <1-132>', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.ps.max = x.neg ? 1 : x.v[3]; }), { k:'sl' });
I('switchport port-security violation protect|restrict|shutdown', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.ps.viol = x.neg ? 'shutdown' : x.v[3]; }), { k:'sl' });
I('switchport port-security mac-address sticky', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.ps.sticky = !x.neg; i.ps.macs.forEach(m => m.sticky = !x.neg); }), { k:'sl' });
I('spanning-tree portfast', x => onIfs(x, (i, n) => { if (!L2ONLY(x, i)) return '%ERR'; i.pf = !x.neg; if (x.neg) return;
  const trunk = opMode(x.lab, x.dn, n) === 'trunk';
  return `%Warning: portfast should only be enabled on ports connected to a single\n host. Connecting hubs, concentrators, switches, bridges, etc... to this\n interface  when portfast is enabled, can cause temporary bridging loops.\n Use with CAUTION\n\n%Portfast has been configured on ${n} but will only\n have effect when the interface is in a non-trunking mode.`.replace(trunk ? 'XX' : /\n\n%Portfast has been configured on .*\n have effect when the interface is in a non-trunking mode\./s, trunk ? '' : `\n\n%Portfast has been configured on ${n} but will only\n have effect when the interface is in a non-trunking mode.`); }), { k:'sl' });
I('spanning-tree bpduguard enable|disable', x => onIfs(x, i => { if (!L2ONLY(x, i)) return '%ERR'; i.bg = !x.neg && x.v[2] === 'enable'; }), { k:'sl' });
I('encapsulation dot1Q <vlan>', x => onIfs(x, i => { if (i.kind !== 'sub') return '%ERR'; i.dot1q = x.neg ? null : { vid:x.v[2], native:false }; }), { k:'r' });
I('encapsulation dot1Q <vlan> native', x => onIfs(x, i => { if (i.kind !== 'sub') return '%ERR'; i.dot1q = x.neg ? null : { vid:x.v[2], native:true }; }), { k:'r' });
I('ip nat inside|outside', x => onIfs(x, i => { i.nat = x.neg ? null : x.v[2]; }), { k:'r' });
I('ip ospf <1-65535> area <0-4294967295>', x => onIfs(x, i => { i.ospf = x.neg ? null : { pid:x.v[2], area:x.v[4] };
  if (!x.neg && !x.d.ospf) x.d.ospf = { pid:x.v[2], rid:null, nets:[], passive:[], pdef:false, nopass:[], defo:false }; }), { k:'rl' });
I('ip ospf cost <1-65535>', x => onIfs(x, i => { i.cost = x.neg ? null : x.v[3]; }), { k:'rl' });
I('ip ospf priority <0-255>', x => onIfs(x, i => { i.pri = x.neg ? 1 : x.v[3]; }), { k:'rl' });
I('cdp enable', x => onIfs(x, i => { i.cdp = !x.neg; }));
I('lldp transmit', x => onIfs(x, i => { i.ltx = !x.neg; }));
I('lldp receive', x => onIfs(x, i => { i.lrx = !x.neg; }));
I('duplex auto|full|half', x => onIfs(x, i => { if (i.kind !== 'phys') return '%ERR'; i.duplex = x.neg ? 'auto' : x.v[1]; }));
I('speed 10|100|1000|auto', x => onIfs(x, i => { if (i.kind !== 'phys') return '%ERR'; i.speed = x.neg ? 'auto' : x.v[1]; }));

// --- line
const LN = (pat, fn) => cmd('L', pat, fn);
const ln = x => x.d.lines[x.t.ctx];
LN('password <line>', x => { ln(x).pw = x.neg ? null : x.v[1]; return ''; });
LN('password', x => x.neg ? (ln(x).pw = null, '') : '%INC');
LN('login', x => { ln(x).login = x.neg ? null : 'line'; return x.neg || ln(x).pw ? '' : '% Login disabled on line 0, until \'password\' is set'.replace('line 0', x.t.ctx === 'con' ? 'line 0' : 'line 1'); });
LN('login local', x => { ln(x).login = x.neg ? null : 'local'; return ''; });
LN('transport input ssh|telnet|all|none', x => { if (x.t.ctx !== 'vty') return '%ERR'; ln(x).transport = x.neg ? null : x.v[2]; return ''; });
LN('transport input telnet ssh', x => { if (x.t.ctx !== 'vty') return '%ERR'; ln(x).transport = 'telnet ssh'; return ''; });
LN('transport input ssh telnet', x => { if (x.t.ctx !== 'vty') return '%ERR'; ln(x).transport = 'ssh telnet'; return ''; });
LN('exec-timeout <0-35791> <0-2147483>', x => { ln(x).timeout = x.neg ? null : `${x.v[1]} ${x.v[2]}`; return ''; });
LN('exec-timeout <0-35791>', x => { ln(x).timeout = x.neg ? null : `${x.v[1]} 0`; return ''; });
LN('logging synchronous', x => { ln(x).sync = !x.neg; return ''; });

// --- router ospf
const R = (pat, fn) => cmd('R', pat, fn);
R('network <ip> <wild> area <0-4294967295>', x => { const o = x.d.ospf, n = { net:x.v[1], wild:x.v[2], area:x.v[4] };
  const i = o.nets.findIndex(e => e.net === n.net && e.wild === n.wild);
  if (x.neg){ if (i >= 0) o.nets.splice(i, 1); return ''; }
  if (i >= 0){ if (o.nets[i].area !== n.area) return `% OSPF: "network ${n.net} ${n.wild} area ${o.nets[i].area}" is already configured`; return ''; }
  o.nets.push(n); return ''; });
R('router-id <ip>', x => { x.d.ospf.rid = x.neg ? null : x.v[1]; return x.neg ? '' : '% OSPF: Reload or use "clear ip ospf process" command, for this to take effect'.slice(0, 0); });
R('router-id', x => x.neg ? (x.d.ospf.rid = null, '') : '%INC');
R('passive-interface <intf>', x => { const o = x.d.ospf, n = x.v[1];
  if (o.pdef){ o.nopass = x.neg ? [...new Set([...o.nopass, n])] : o.nopass.filter(y => y !== n); return ''; }
  o.passive = x.neg ? o.passive.filter(y => y !== n) : [...new Set([...o.passive, n])]; return ''; });
R('passive-interface default', x => { x.d.ospf.pdef = !x.neg; x.d.ospf.nopass = []; x.d.ospf.passive = []; return ''; });
R('default-information originate', x => { x.d.ospf.defo = !x.neg; return ''; });
R('auto-cost reference-bandwidth <1-4294967>', x => '');

// --- vlan
cmd('V', 'name <word>', x => { x.t.ctx.forEach(v => x.d.vlans[v] = x.neg ? defaultVName(v) : x.v[1]); return ''; });

// --- available in every config sub-mode
cmd('CILRV', 'exit', x => { x.t.mode = x.t.mode === 'C' ? 'P' : 'C'; x.t.ctx = null; return ''; });
cmd('CILRV', 'end', x => { x.t.mode = 'P'; x.t.ctx = null; return `${stamp(x.lab)}%SYS-5-CONFIG_I: Configured from console by console`; });
cmd('CILRV', 'do <line>', x => { const save = x.t.mode, ctx = x.t.ctx; x.t.mode = 'P'; const r = runLine(x.lab, x.dn, x.v[1], true); x.t.mode = save; x.t.ctx = ctx; return r; });

// ---------------------------------------------------------------- parser
function tokenize(line){
  const toks = []; const re = /\S+/g; let m;
  while ((m = re.exec(line))) toks.push({ t:m[0], off:m.index });
  // glue "gig 0/1", "vlan 10", "loopback 0" after a word that expects an interface
  const out = [];
  for (let i = 0; i < toks.length; i++){
    const a = toks[i], b = toks[i + 1], prev = out[out.length - 1];
    const expectsIf = prev && /^(interfaces?|in?t?e?r?f?a?c?e?s?|passive-interface|source)$/i.test(prev.t) && ['interface','interfaces','passive-interface','source'].some(k => k.startsWith(prev.t.toLowerCase()) && prev.t.length >= 2);
    if (expectsIf && b && /^[a-z-]+$/i.test(a.t) && /^\d+(\/\d+)?(\.\d+)?$/.test(b.t) && TYPES.some(([T]) => T.toLowerCase().startsWith(a.t.toLowerCase()))){ out.push({ t:a.t + b.t, off:a.off }); i++; continue; }
    out.push(a);
  }
  return out;
}
const kindOk = (c, D) => !c.k || c.k.includes(D.kind === 'router' ? 'r' : D.kind === 'l3sw' ? 'l' : 's');
function matchCmds(cands, toks, D, line, neg){
  let states = cands.map(c => ({ c, v:[] })), done = [];
  for (let i = 0; i < toks.length; i++){
    const tk = toks[i].t, lo = tk.toLowerCase(), hits = new Map(), next = [];
    for (const s of states){
      const pt = s.c.pt[s.v.length]; if (!pt) continue;
      if (pt.kw){ pt.kw.forEach(k => { if (k.toLowerCase().startsWith(lo)) (hits.get(k) || hits.set(k, []).get(k)).push(s); }); continue; }
      if (pt.ty === '<line>'){ done.push({ c:s.c, v:[...s.v, line.slice(toks[i].off)] }); continue; }
      const val = typed(pt.ty, tk, D); if (val !== undefined) next.push({ c:s.c, v:[...s.v, val] });
    }
    if (hits.size){
      let keys = [...hits.keys()]; const ex = keys.find(k => k.toLowerCase() === lo); if (ex) keys = [ex];
      if (keys.length === 1) next.push(...hits.get(keys[0]).map(s => ({ c:s.c, v:[...s.v, keys[0]] })));
      else if (!next.length && !done.length) return { err:'ambig', at:i };
    }
    if (!next.length){ if (done.length) return { ok:done[0] }; return { err:'invalid', at:i }; }
    states = next;
  }
  const full = states.filter(s => s.v.length === s.c.pt.length || (neg && s.c.pt.slice(s.v.length).every(isTyped) && !s.c.pt.slice(s.v.length).some(p => p.ty === '<line>' && false)));
  const exact = full.filter(s => s.v.length === s.c.pt.length);
  if (neg){ const nf = full.filter(s => s.c.nopre); if (exact.length) return { ok:exact[0] }; if (nf.length) return { ok:nf[0] }; if (full.length) return { ok:full[0] }; }
  else { const nn = exact.filter(s => !s.c.nopre); if (nn.length) return { ok:nn[0] }; }
  if (done.length) return { ok:done[0] };
  return { err:'incomplete', states };
}
function candidates(mode, D){ return G.filter(c => c.modes.includes(mode) && kindOk(c, D)); }
function err(prompt, line, at, toks, kind){
  if (kind === 'ambig') return `% Ambiguous command:  "${line.trim()}"`;
  if (kind === 'incomplete') return '% Incomplete command.';
  const off = toks[at] ? toks[at].off : line.length;
  return `${' '.repeat(prompt.length + off)}^\n% Invalid input detected at '^' marker.`;
}
function promptOf(lab, dn){
  const D = lab.devs[dn], t = lab.term[dn];
  if (t.pending){ const p = t.pending; return p.kind === 'enable' || p.kind === 'login' || p.kind === 'pw' ? 'Password: ' : p.kind === 'user' ? 'Username: ' : p.kind === 'copy' ? 'Destination filename [startup-config]? ' : p.kind === 'rsa' ? 'How many bits in the modulus [512]: ' : p.kind === 'reloadSave' ? 'System configuration has been modified. Save? [yes/no]: ' : p.kind === 'reload' ? 'Proceed with reload? [confirm]' : p.kind === 'erase' ? 'Erasing the nvram filesystem will remove all configuration files! Continue? [confirm]' : ''; }
  if (t.off) return '';
  const h = D.host;
  return { U:`${h}>`, P:`${h}#`, C:`${h}(config)#`, I: t.range ? `${h}(config-if-range)#` : (t.mode === 'I' && t.ctx && String(t.ctx[0]).includes('.')) ? `${h}(config-subif)#` : `${h}(config-if)#`, L:`${h}(config-line)#`, R:`${h}(config-router)#`, V:`${h}(config-vlan)#` }[t.mode];
}
function handlePending(lab, dn, input){
  const t = lab.term[dn], D = lab.devs[dn], p = t.pending; t.pending = null;
  switch (p.kind){
    case 'enable': { const ok = (D.en.secret && input === D.en.secret) || (!D.en.secret && D.en.pass && input === D.en.pass);
      if (ok){ t.mode = 'P'; return ''; } p.tries++; if (p.tries >= 3) return '% Bad secrets\n'; t.pending = p; return ''; }
    case 'copy': saveCfg({ d:D }); return 'Building configuration...\n[OK]';
    case 'rsa': { const n = input.trim() === '' ? 512 : +input; if (!(n >= 360 && n <= 4096)) return '% Invalid modulus size'; return genKey({ d:D, lab }, n); }
    case 'reloadSave': { if (/^y/i.test(input)) saveCfg({ d:D }); else if (!/^n/i.test(input)) { t.pending = p; return '% Please answer \'yes\' or \'no\'.'; } t.pending = { kind:'reload' }; return /^y/i.test(input) ? 'Building configuration...\n[OK]' : ''; }
    case 'reload': { if (input && !/^y/i.test(input)) return ''; return doReload(lab, dn); }
    case 'erase': { if (input && !/^y/i.test(input)) return ''; D.startup = null; return '[OK]\nErase of nvram: complete'; }
    case 'login': { const c = D.lines.con; if (input === c.pw){ t.mode = 'U'; return ''; } p.tries = (p.tries || 0) + 1; if (p.tries >= 3) { t.off = true; return '% Bad passwords\n'; } t.pending = p; return ''; }
    case 'user': { t.pending = { kind:'pw', user:input }; return ''; }
    case 'pw': { const u = D.users[p.user]; if (u && u.pw === input){ t.mode = (u.priv === 15) ? 'P' : 'U'; return ''; } t.pending = { kind:'user' }; return '% Login invalid\n'; }
  }
  return '';
}
function doReload(lab, dn){
  const D = lab.devs[dn], fresh = mkDev(dn, D.kind, D.kind === 'router' ? 'Router' : 'Switch');
  const keep = D.startup ? clone(D.startup) : null;
  Object.keys(D).forEach(k => delete D[k]); Object.assign(D, fresh, keep || {});
  D.startup = keep ? clone(keep) : null;
  const t = lab.term[dn]; t.mode = 'U'; t.ctx = null; t.off = false;
  lab.nat[dn] = [];
  settle(lab); lab.logs[dn] = [];
  return `\n${stamp(lab)}%SYS-5-RELOAD: Reload requested by console. Reload Reason: Reload Command.\n\nSystem Bootstrap, Version 15.0(1r)M16, RELEASE SOFTWARE (fc1)\nCopyright (c) 1986-2020 by cisco Systems, Inc.\n\nReadonly ROMMON initialized\n...\n${keep ? '' : '\n         --- System Configuration Dialog ---\n\nWould you like to enter the initial configuration dialog? [yes/no]: no\n'}\nPress RETURN to get started!\n`;
}
function runLine(lab, dn, raw, nested){
  const D = lab.devs[dn], t = lab.term[dn];
  if (t.pending) return handlePending(lab, dn, raw);
  if (t.off){
    t.off = false; let o = D.banner ? `\n${D.banner}\n\n` : '';
    const c = D.lines.con;
    if (c.login === 'line' && c.pw){ t.pending = { kind:'login' }; return o + 'User Access Verification\n'; }
    if (c.login === 'local' && Object.keys(D.users).length){ t.pending = { kind:'user' }; return o + 'User Access Verification\n'; }
    return o;
  }
  let line = raw.replace(/\s+$/, '');
  if (!line.trim()) return '';
  if (!nested){ t.hist.push(line.trim()); if (t.hist.length > 50) t.hist.shift(); }
  let filter = null;
  const pi = line.indexOf(' | ');
  if (pi > 0 && /^\s*(do\s+)?sh/i.test(line)){ filter = line.slice(pi + 3).trim(); line = line.slice(0, pi); }
  const prompt = nested ? `${D.host}#` : promptOf(lab, dn);
  let toks = tokenize(line), neg = false;
  if (toks.length && toks[0].t.toLowerCase() === 'no' && 'CILRV'.includes(t.mode)){ neg = true; toks = toks.slice(1); if (!toks.length) return '% Incomplete command.'; }
  let mode = t.mode, res = matchCmds(candidates(mode, D), toks, D, line, neg);
  if (res.err && 'ILRV'.includes(mode)){ const g = matchCmds(candidates('C', D), toks, D, line, neg); if (g.ok){ t.mode = 'C'; t.ctx = null; t.range = false; res = g; mode = 'C'; } }
  if (res.err){
    if (res.err === 'invalid' && res.at === 0 && toks.length === 1 && 'UP'.includes(mode) && !neg){
      if (D.lookup) return `Translating "${toks[0].t}"...domain server (255.255.255.255)\n% Unknown command or computer name, or unable to find computer address`;
      return `Translating "${toks[0].t}"\n% Unknown command or computer name, or unable to find computer address`;
    }
    return err(prompt, line, res.at, toks, res.err);
  }
  const s = res.ok;
  const x = { lab, dn, d:D, t, v:s.v, neg };
  let o = s.c.fn(x);
  if (o === '%ERR') return err(prompt, line, 0, toks, 'invalid');
  if (o === '%INC') return '% Incomplete command.';
  if (o === null) o = '';
  if (filter && o){
    const fm = filter.match(/^(i|in|inc|incl|inclu|includ|include|s|se|sec|sect|secti|sectio|section|b|be|beg|begi|begin)\s+(.+)$/i);
    if (!fm) return `${' '.repeat(prompt.length + pi + 3)}^\n% Invalid input detected at '^' marker.`;
    const re = new RegExp(fm[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ls = o.split('\n');
    if (/^i/i.test(fm[1])) o = ls.filter(l => re.test(l)).join('\n');
    else if (/^b/i.test(fm[1])){ const k = ls.findIndex(l => re.test(l)); o = k >= 0 ? ls.slice(k).join('\n') : ''; }
    else { const r = []; for (let k = 0; k < ls.length; k++){ if (!ls[k].startsWith(' ') && re.test(ls[k])){ r.push(ls[k]); while (k + 1 < ls.length && ls[k + 1].startsWith(' ')) r.push(ls[++k]); } } o = r.join('\n'); }
  }
  if (!nested) settle(lab);
  return o;
}

// ---------------------------------------------------------------- help (?) and Tab
function nextOptions(lab, dn, toksBefore, neg){
  const D = lab.devs[dn], t = lab.term[dn];
  const modes = 'ILRV'.includes(t.mode) && !toksBefore.length ? [t.mode, 'C'] : [t.mode];
  let states = []; modes.forEach(m => candidates(m, D).forEach(c => states.push({ c, v:[] })));
  for (const tk of toksBefore){
    const lo = tk.t.toLowerCase(), next = [], hits = new Map();
    for (const s of states){ const pt = s.c.pt[s.v.length]; if (!pt) continue;
      if (pt.kw){ pt.kw.forEach(k => { if (k.toLowerCase().startsWith(lo)) (hits.get(k) || hits.set(k, []).get(k)).push(s); }); continue; }
      if (pt.ty === '<line>') continue;
      const val = typed(pt.ty, tk.t, D); if (val !== undefined) next.push({ c:s.c, v:[...s.v, val] }); }
    let keys = [...hits.keys()]; const ex = keys.find(k => k.toLowerCase() === lo); if (ex) keys = [ex];
    if (keys.length === 1) next.push(...hits.get(keys[0]).map(s => ({ c:s.c, v:[...s.v, keys[0]] })));
    if (!next.length) return null;
    states = next;
  }
  return states;
}
function help(lab, dn, line){
  const D = lab.devs[dn], t = lab.term[dn];
  if (t.pending || t.off) return '';
  const body = line.slice(0, -1), partial = !/\s$/.test(body) && body.length > 0;
  let toks = tokenize(body), neg = false;
  if (toks.length && toks[0].t.toLowerCase() === 'no' && 'CILRV'.includes(t.mode) && (toks.length > 1 || !partial)){ neg = true; toks = toks.slice(1); }
  const before = partial ? toks.slice(0, -1) : toks, pre = partial ? toks[toks.length - 1].t.toLowerCase() : '';
  const states = nextOptions(lab, dn, before, neg);
  if (!states) return err(promptOf(lab, dn), body, before.length - 1, before, 'invalid');
  const opts = new Map(); let cr = false;
  states.forEach(s => { const pt = s.c.pt[s.v.length];
    if (!pt){ cr = true; return; }
    if (neg && s.c.pt.slice(s.v.length).every(isTyped)) cr = true;
    if (pt.kw) pt.kw.forEach(k => { if (k.toLowerCase().startsWith(pre)) opts.set(k, HELP[k] || ''); });
    else if (!partial){
      if (pt.ty === '<intf>' || pt.ty === '<intfc>') TYPES.filter(([T]) => D.kind !== 'router' || (T !== 'FastEthernet' && T !== 'Vlan')).forEach(([T, h]) => opts.set(T, h));
      else { const m = pt.ty.match(/^<(\d+-\d+)>$/); const d = TYP[pt.ty]; opts.set(m ? `<${m[1]}>` : d ? d[0] : pt.ty, d ? d[1] : ''); }
    } else if ((pt.ty === '<intf>' || pt.ty === '<intfc>') && /^[a-z]+$/i.test(pre)) TYPES.forEach(([T]) => { if (T.toLowerCase().startsWith(pre)) opts.set(T, ''); });
  });
  if (!body.trim() && 'UP'.includes(t.mode)) {}
  if (partial){ const l = [...opts.keys()].sort(); return l.length ? l.join('  ') : `% Unrecognized command`; }
  const rows = [...opts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, h]) => `  ${pad(k, 20)} ${h}`);
  if (cr) rows.push('  <cr>');
  return rows.length ? rows.join('\n') : '% Unrecognized command';
}
function complete(lab, dn, line){
  const t = lab.term[dn]; if (t.pending || t.off || /\s$/.test(line) || !line.trim()) return line;
  let toks = tokenize(line); const neg = toks.length > 1 && toks[0].t.toLowerCase() === 'no' && 'CILRV'.includes(t.mode);
  const base = neg ? toks.slice(1) : toks, last = base[base.length - 1], pre = last.t.toLowerCase();
  const states = nextOptions(lab, dn, base.slice(0, -1), neg); if (!states) return line;
  const kws = new Set(), types = new Set();
  states.forEach(s => { const pt = s.c.pt[s.v.length]; if (!pt) return; if (pt.kw) pt.kw.forEach(k => { if (k.toLowerCase().startsWith(pre)) kws.add(k); });
    else if ((pt.ty === '<intf>' || pt.ty === '<intfc>') && /^[a-z]+\d?/i.test(pre)){ const m = last.t.match(/^([a-z-]+)(.*)$/i); TYPES.forEach(([T]) => { if (T.toLowerCase().startsWith(m[1].toLowerCase())) types.add(T + m[2]); }); } });
  const all = [...kws, ...types];
  if (all.length !== 1) return line;
  const word = all[0], keep = line.slice(0, last.off);
  return keep + word + (kws.size ? ' ' : '');
}

// ---------------------------------------------------------------- public API
function run(lab, dn, line){
  const out = runLine(lab, dn, line, false);
  return out;
}
function ctrlZ(lab, dn){ const t = lab.term[dn]; if (t.pending){ t.pending = null; return ''; } if ('CILRV'.includes(t.mode)){ t.mode = 'P'; t.ctx = null; settle(lab); return `${stamp(lab)}%SYS-5-CONFIG_I: Configured from console by console`; } return ''; }
function script(lab, dn, lines){ lines.forEach(l => runLine(lab, dn, l, false)); lab.term[dn].hist = []; lab.logs[dn] = []; }
function takeLogs(lab, dn){ const l = lab.logs[dn]; lab.logs[dn] = []; return l; }
const secret = (lab, dn) => { const p = lab.term[dn].pending; return !!p && ['enable','login','pw'].includes(p.kind); };
function q(lab){
  const eps = endpoints(lab), os = ospfState(lab, eps);
  return {
    dev:n => lab.devs[n], ifc:(n, i) => lab.devs[n].ifs[i], up:(n, i) => physUp(lab, n, i), state:(n, i) => lineState(lab, n, i), op:(n, i) => opMode(lab, n, i),
    svi:(n, v) => sviUp(lab, n, v), routes:n => rtable(lab, n, eps, os), hasRoute:(n, net, len, code) => rtable(lab, n, eps, os).some(r => n2ip(r.net) === net && r.len === len && (!code || r.code.startsWith(code))),
    nbrs:n => os.adj.filter(j => j.a === n || j.b === n).map(j => os.rid[j.a === n ? j.b : j.a]), rid:n => os.rid[n],
    ping:(n, ip, src) => ping(clone(lab), n, ip, src).ok, pinged:(n, ip) => lab.pings.some(p => p.dn === n && p.dst === ip && p.ok),
    stpRoot:v => stpVlan(lab, v).root, inR, fmtR, cfg:n => cfgText(lab, n).join('\n'), saved:n => !!lab.devs[n].startup && !modified(lab, n),
    cdp:(n) => cdpNbrs(lab, n, 'cdp') || [], lldp:(n) => cdpNbrs(lab, n, 'lldp') || [], mode:n => lab.term[n].mode,
  };
}
const api = { newLab, run, prompt:promptOf, help, complete, ctrlZ, script, takeLogs, secret, q, ifSort, settle, cfgText };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.IOS = api;
})(typeof window !== 'undefined' ? window : globalThis);
