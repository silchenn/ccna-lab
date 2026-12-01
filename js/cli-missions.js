/* CCNA Interactive Lab · CLI missions. Each mission: a preset (scripts run through the engine), a goal, checks against live state, hints, and a reference answer. */
(function (root) {
'use strict';
const IOS = root.IOS || (typeof require !== 'undefined' ? require('./ios-engine.js') : null);

// ---------------------------------------------------------------- preset building blocks
const W = (...l) => ['enable', 'configure terminal', ...l, 'end'];
const P = {
  R1host: W('hostname R1', 'no ip domain-lookup'),
  R1addr: W('hostname R1', 'no ip domain-lookup',
    'interface g0/0', 'ip address 10.0.0.1 255.255.255.252', 'no shutdown',
    'interface g0/1', 'ip address 203.0.113.2 255.255.255.248', 'no shutdown',
    'interface g0/2', 'ip address 10.0.12.1 255.255.255.252', 'no shutdown'),
  R2addr: W('hostname R2', 'no ip domain-lookup',
    'interface g0/2', 'ip address 10.0.12.2 255.255.255.252', 'no shutdown',
    'interface g0/0', 'ip address 192.168.2.1 255.255.255.0', 'no shutdown'),
  DSWhost: W('hostname DSW1', 'no ip domain-lookup'),
  DSWaddr: W('hostname DSW1', 'no ip domain-lookup', 'vlan 10', 'name SALES', 'vlan 20', 'name ENG', 'vlan 99', 'name MGMT',
    'interface g0/2', 'no switchport', 'ip address 10.0.0.2 255.255.255.252'),
  DSWtrunk: W('interface g0/1', 'switchport trunk encapsulation dot1q', 'switchport mode trunk', 'switchport trunk native vlan 99', 'switchport trunk allowed vlan 10,20,99'),
  DSWsvi: W('ip routing',
    'interface vlan 10', 'ip address 192.168.10.1 255.255.255.0', 'no shutdown',
    'interface vlan 20', 'ip address 192.168.20.1 255.255.255.0', 'no shutdown',
    'interface vlan 99', 'ip address 192.168.99.1 255.255.255.0', 'no shutdown'),
  ASWhost: W('hostname ASW1', 'no ip domain-lookup'),
  ASWvlan: W('hostname ASW1', 'no ip domain-lookup', 'vlan 10', 'name SALES', 'vlan 20', 'name ENG', 'vlan 99', 'name MGMT',
    'interface fa0/1', 'switchport mode access', 'switchport access vlan 10',
    'interface fa0/2', 'switchport mode access', 'switchport access vlan 20',
    'interface vlan 99', 'ip address 192.168.99.11 255.255.255.0', 'no shutdown', 'exit', 'ip default-gateway 192.168.99.1'),
  ASWtrunk: W('interface g0/1', 'switchport mode trunk', 'switchport trunk native vlan 99', 'switchport trunk allowed vlan 10,20,99'),
  R1static: W('ip route 192.168.10.0 255.255.255.0 10.0.0.2', 'ip route 192.168.20.0 255.255.255.0 10.0.0.2', 'ip route 192.168.99.0 255.255.255.0 10.0.0.2',
    'ip route 192.168.2.0 255.255.255.0 10.0.12.2', 'ip route 0.0.0.0 0.0.0.0 203.0.113.1'),
  R2static: W('ip route 0.0.0.0 0.0.0.0 10.0.12.1'),
  DSWstatic: W('ip route 0.0.0.0 0.0.0.0 10.0.0.1'),
};
// whole-lab levels
const LV = {
  blank: {},
  addr: { R1:[P.R1addr], R2:[P.R2addr], DSW1:[P.DSWaddr], ASW1:[P.ASWhost] },
  campus: { R1:[P.R1addr], R2:[P.R2addr], DSW1:[P.DSWaddr, P.DSWtrunk, P.DSWsvi], ASW1:[P.ASWvlan, P.ASWtrunk] },
  routed: { R1:[P.R1addr, P.R1static], R2:[P.R2addr, P.R2static], DSW1:[P.DSWaddr, P.DSWtrunk, P.DSWsvi, P.DSWstatic], ASW1:[P.ASWvlan, P.ASWtrunk] },
};
const merge = (...ps) => { const o = {}; ps.forEach(p => Object.entries(p).forEach(([d, l]) => (o[d] = o[d] || []).push(...l))); return o; };
function build(preset){
  const lab = IOS.newLab();
  ['R1','R2','DSW1','ASW1'].forEach(d => { (preset[d] || []).forEach(s => IOS.script(lab, d, s)); const t = lab.term[d]; t.mode = 'U'; t.ctx = null; t.pending = null; });
  lab.pings = []; lab.arp = {};
  ['R1','R2','DSW1','ASW1'].forEach(d => IOS.takeLogs(lab, d));
  return lab;
}

// helpers for checks
const allowedIs = (q, d, i, want) => q.fmtR(q.ifc(d, i).sw.allowed) === want;
const H = (zh, en) => ({ zh, en });

// ---------------------------------------------------------------- missions
const M = [];
const add = m => M.push(m);

// ===== basics
add({ id:'b1', mod:'basic', devs:['R1'], preset:LV.blank,
  title:H('模式与主机名', 'Modes and hostname'),
  story:H('一台全新的路由器。先学会在各个模式之间移动：用户模式 > 特权模式 # > 全局配置 (config)#。',
          'A brand-new router. Learn to move between modes: user >, privileged #, global config (config)#.'),
  checks:[
    { t:H('主机名改为 R1', 'Hostname is R1'), f:q => q.dev('R1').host === 'R1' },
    { t:H('关闭 DNS 查询（打错命令时不再卡住）', 'DNS lookup disabled (typos no longer hang)'), f:q => !q.dev('R1').lookup },
    { t:H('回到特权模式 R1#', 'Back in privileged mode R1#'), f:q => q.mode('R1') === 'P' },
  ],
  hints:[H('enable → configure terminal', 'enable → configure terminal'), H('hostname R1 · no ip domain-lookup', 'hostname R1 · no ip domain-lookup'), H('end 或 Ctrl+Z 回到 #', 'end or Ctrl+Z returns to #')],
  answer:{ R1:['enable', 'configure terminal', 'hostname R1', 'no ip domain-lookup', 'end'] } });

add({ id:'b2', mod:'basic', devs:['R1','R2'], preset:{ R1:[P.R1host], R2:[P.R2addr] },
  title:H('接口地址与 ping', 'Interface address and ping'),
  story:H('R2 已经配好了 G0/2 = 10.0.12.2/30。给 R1 的 G0/2 配地址并打开接口，然后 ping 对端验证。记住：路由器接口默认是 shutdown 的。',
          'R2 G0/2 is already 10.0.12.2/30. Address R1 G0/2, bring it up, then ping the far end. Remember: router interfaces start shut down.'),
  checks:[
    { t:H('R1 G0/2 = 10.0.12.1 255.255.255.252', 'R1 G0/2 = 10.0.12.1 255.255.255.252'), f:q => q.ifc('R1','GigabitEthernet0/2').ip === '10.0.12.1' && q.ifc('R1','GigabitEthernet0/2').mask === '255.255.255.252' },
    { t:H('G0/2 状态 up/up', 'G0/2 is up/up'), f:q => q.state('R1','GigabitEthernet0/2')[1] === 'up' },
    { t:H('在 R1 上成功 ping 10.0.12.2', 'Successful ping from R1 to 10.0.12.2'), f:q => q.pinged('R1','10.0.12.2') },
  ],
  hints:[H('interface g0/2', 'interface g0/2'), H('ip address 10.0.12.1 255.255.255.252 → no shutdown', 'ip address 10.0.12.1 255.255.255.252 → no shutdown'), H('end → ping 10.0.12.2（第一个点是 ARP）', 'end → ping 10.0.12.2 (the first dot is ARP)')],
  answer:{ R1:['enable', 'conf t', 'int g0/2', 'ip address 10.0.12.1 255.255.255.252', 'no shut', 'end', 'ping 10.0.12.2'] } });

add({ id:'b3', mod:'basic', devs:['R1'], preset:{ R1:[P.R1addr] },
  title:H('保存配置', 'Save the configuration'),
  story:H('running-config 在内存里，重启就没了。把它保存到 NVRAM（startup-config），然后用 show startup-config 确认。',
          'running-config lives in RAM and is lost on reload. Save it to NVRAM (startup-config), then confirm with show startup-config.'),
  checks:[ { t:H('startup-config 与 running-config 一致', 'startup-config matches running-config'), f:q => q.saved('R1') } ],
  hints:[H('copy running-config startup-config（简写 copy run start）', 'copy running-config startup-config (copy run start)'), H('提示 Destination filename 时直接回车', 'Press Enter at the Destination filename prompt'), H('write memory 也可以', 'write memory also works')],
  answer:{ R1:['enable', 'copy run start', ''] } });

// ===== device security
add({ id:'s1', mod:'sec', devs:['R1'], preset:{ R1:[P.R1addr] },
  title:H('密码与横幅', 'Passwords and banner'),
  story:H('给 R1 上锁：特权模式用 enable secret 保护，console 线路要求密码，所有明文密码加密，再加一条 MOTD 警告横幅。',
          'Lock down R1: protect privileged mode with enable secret, require a console password, encrypt all plain-text passwords and add a MOTD warning banner.'),
  checks:[
    { t:H('enable secret 已设置', 'enable secret is set'), f:q => !!q.dev('R1').en.secret },
    { t:H('console 0 有 password 且 login', 'console 0 has a password and login'), f:q => { const c = q.dev('R1').lines.con; return !!c.pw && c.login === 'line'; } },
    { t:H('service password-encryption', 'service password-encryption'), f:q => q.dev('R1').spe },
    { t:H('banner motd 已设置', 'banner motd is set'), f:q => !!q.dev('R1').banner },
  ],
  hints:[H('enable secret <密码>', 'enable secret <password>'), H('line console 0 → password <密码> → login', 'line console 0 → password <pw> → login'), H('service password-encryption · banner motd #Authorized only#', 'service password-encryption · banner motd #Authorized only#')],
  answer:{ R1:['enable', 'conf t', 'enable secret Cisc0!', 'line con 0', 'password c0nsole', 'login', 'exit', 'service password-encryption', 'banner motd #Authorized access only#', 'end'] } });

add({ id:'s2', mod:'sec', devs:['R1'], preset:{ R1:[P.R1addr] },
  title:H('开启 SSH', 'Enable SSH'),
  story:H('只允许 SSH v2 远程登录 R1，用本地账号认证。RSA 密钥需要主机名和域名都已设置。',
          'Allow only SSH v2 into R1, authenticated by a local account. RSA keys need both a hostname and a domain name.'),
  checks:[
    { t:H('ip domain-name 已设置', 'ip domain-name is set'), f:q => !!q.dev('R1').domain },
    { t:H('RSA 密钥 ≥ 768 位（v2 要求）', 'RSA key ≥ 768 bits (needed for v2)'), f:q => q.dev('R1').rsa >= 768 },
    { t:H('ip ssh version 2', 'ip ssh version 2'), f:q => q.dev('R1').ssh === 2 },
    { t:H('本地用户（secret）', 'A local user (secret)'), f:q => Object.values(q.dev('R1').users).some(u => u.type === 'secret') },
    { t:H('vty：login local + transport input ssh', 'vty: login local + transport input ssh'), f:q => { const v = q.dev('R1').lines.vty; return v.login === 'local' && v.transport === 'ssh'; } },
  ],
  hints:[H('ip domain-name ccna.lab', 'ip domain-name ccna.lab'), H('crypto key generate rsa → 输入 1024', 'crypto key generate rsa → enter 1024'), H('username admin secret … · ip ssh version 2', 'username admin secret … · ip ssh version 2'), H('line vty 0 4 → login local → transport input ssh', 'line vty 0 4 → login local → transport input ssh')],
  answer:{ R1:['enable', 'conf t', 'ip domain-name ccna.lab', 'crypto key generate rsa', '1024', 'ip ssh version 2', 'username admin secret Adm1n!', 'line vty 0 4', 'login local', 'transport input ssh', 'end'] } });

// ===== VLAN
add({ id:'v1', mod:'vlan', devs:['ASW1'], preset:{ ASW1:[P.ASWhost] },
  title:H('创建 VLAN', 'Create VLANs'),
  story:H('在接入交换机 ASW1 上建 VLAN 10 SALES、VLAN 20 ENG、VLAN 99 MGMT。用 show vlan brief 检查。',
          'On access switch ASW1 create VLAN 10 SALES, VLAN 20 ENG and VLAN 99 MGMT. Check with show vlan brief.'),
  checks:[
    { t:H('VLAN 10 名为 SALES', 'VLAN 10 named SALES'), f:q => q.dev('ASW1').vlans[10] === 'SALES' },
    { t:H('VLAN 20 名为 ENG', 'VLAN 20 named ENG'), f:q => q.dev('ASW1').vlans[20] === 'ENG' },
    { t:H('VLAN 99 名为 MGMT', 'VLAN 99 named MGMT'), f:q => q.dev('ASW1').vlans[99] === 'MGMT' },
  ],
  hints:[H('vlan 10 → name SALES', 'vlan 10 → name SALES'), H('在 (config-vlan)# 里直接输入 vlan 20 也能切换', 'Typing vlan 20 inside (config-vlan)# switches VLAN')],
  answer:{ ASW1:['enable', 'conf t', 'vlan 10', 'name SALES', 'vlan 20', 'name ENG', 'vlan 99', 'name MGMT', 'end'] } });

add({ id:'v2', mod:'vlan', devs:['ASW1'], preset:{ ASW1:[W('hostname ASW1', 'no ip domain-lookup', 'vlan 10', 'name SALES', 'vlan 20', 'name ENG')] },
  title:H('Access 端口', 'Access ports'),
  story:H('PC1 接 Fa0/1 属于 VLAN 10，PC2 接 Fa0/2 属于 VLAN 20。把端口固定成 access 模式（关掉 DTP 协商）。',
          'PC1 on Fa0/1 belongs in VLAN 10, PC2 on Fa0/2 in VLAN 20. Hard-set the ports to access mode (no DTP negotiation).'),
  checks:[
    { t:H('Fa0/1：mode access，VLAN 10', 'Fa0/1: mode access, VLAN 10'), f:q => { const i = q.ifc('ASW1','FastEthernet0/1'); return i.sw.mode === 'access' && i.sw.access === 10; } },
    { t:H('Fa0/2：mode access，VLAN 20', 'Fa0/2: mode access, VLAN 20'), f:q => { const i = q.ifc('ASW1','FastEthernet0/2'); return i.sw.mode === 'access' && i.sw.access === 20; } },
  ],
  hints:[H('interface fa0/1 → switchport mode access → switchport access vlan 10', 'interface fa0/1 → switchport mode access → switchport access vlan 10'), H('show vlan brief / show interfaces fa0/1 switchport', 'show vlan brief / show interfaces fa0/1 switchport')],
  answer:{ ASW1:['enable', 'conf t', 'int fa0/1', 'switchport mode access', 'switchport access vlan 10', 'int fa0/2', 'switchport mode access', 'switchport access vlan 20', 'end'] } });

add({ id:'v3', mod:'vlan', devs:['DSW1','ASW1'], preset:{ DSW1:[P.DSWaddr, P.DSWsvi], ASW1:[P.ASWvlan] },
  title:H('802.1Q Trunk', '802.1Q trunk'),
  story:H('把 DSW1 G0/1 ↔ ASW1 G0/1 做成 trunk：native VLAN 99，只允许 10,20,99。注意 3560 要先指定封装才能设 mode trunk。完成后 DSW1 应能 ping 通 PC1 (192.168.10.10)。',
          'Make DSW1 G0/1 ↔ ASW1 G0/1 a trunk: native VLAN 99, allow only 10,20,99. The 3560 needs an encapsulation before mode trunk. Afterwards DSW1 should reach PC1 (192.168.10.10).'),
  checks:[
    { t:H('两端都在 trunking', 'Both ends trunking'), f:q => q.op('DSW1','GigabitEthernet0/1') === 'trunk' && q.op('ASW1','GigabitEthernet0/1') === 'trunk' },
    { t:H('两端 native VLAN 99', 'Native VLAN 99 on both ends'), f:q => q.ifc('DSW1','GigabitEthernet0/1').sw.native === 99 && q.ifc('ASW1','GigabitEthernet0/1').sw.native === 99 },
    { t:H('两端 allowed = 10,20,99', 'Allowed = 10,20,99 on both ends'), f:q => allowedIs(q, 'DSW1', 'GigabitEthernet0/1', '10,20,99') && allowedIs(q, 'ASW1', 'GigabitEthernet0/1', '10,20,99') },
    { t:H('DSW1 能 ping 通 192.168.10.10', 'DSW1 can ping 192.168.10.10'), f:q => q.ping('DSW1','192.168.10.10') },
  ],
  hints:[H('DSW1：switchport trunk encapsulation dot1q → switchport mode trunk', 'DSW1: switchport trunk encapsulation dot1q → switchport mode trunk'), H('switchport trunk native vlan 99 · switchport trunk allowed vlan 10,20,99', 'switchport trunk native vlan 99 · switchport trunk allowed vlan 10,20,99'), H('show interfaces trunk 两边都看', 'Check show interfaces trunk on both sides')],
  answer:{ DSW1:['enable', 'conf t', 'int g0/1', 'switchport trunk encapsulation dot1q', 'switchport mode trunk', 'switchport trunk native vlan 99', 'switchport trunk allowed vlan 10,20,99', 'end'],
           ASW1:['enable', 'conf t', 'int g0/1', 'switchport mode trunk', 'switchport trunk native vlan 99', 'switchport trunk allowed vlan 10,20,99', 'end'] } });

add({ id:'v4', mod:'vlan', devs:['DSW1','ASW1'], fault:true, preset:merge(LV.campus, { ASW1:[W('interface g0/1', 'switchport trunk allowed vlan 20')] }),
  title:H('故障：PC1 断网了', 'Fault: PC1 lost its network'),
  story:H('同事想“给 trunk 加上 VLAN 20”，结果 PC1（VLAN 10）和管理 VLAN 99 都断了。找到原因并修好，不要影响 VLAN 20。',
          'A colleague wanted to "add VLAN 20 to the trunk" and now PC1 (VLAN 10) and management VLAN 99 are down. Find the cause and fix it without breaking VLAN 20.'),
  checks:[
    { t:H('ASW1 trunk 允许 10,20,99', 'ASW1 trunk allows 10,20,99'), f:q => [10, 20, 99].every(v => q.inR(q.ifc('ASW1','GigabitEthernet0/1').sw.allowed, v)) },
    { t:H('DSW1 能 ping 通 PC1 192.168.10.10', 'DSW1 can ping PC1 192.168.10.10'), f:q => q.ping('DSW1','192.168.10.10') },
    { t:H('DSW1 能 ping 通 ASW1 管理地址 192.168.99.11', 'DSW1 can ping ASW1 management 192.168.99.11'), f:q => q.ping('DSW1','192.168.99.11') },
  ],
  hints:[H('先在两边 show interfaces trunk，对比 allowed 列表', 'Run show interfaces trunk on both sides and compare the allowed lists'), H('不带 add 的 allowed vlan 会覆盖整个列表', 'allowed vlan without add overwrites the whole list'), H('switchport trunk allowed vlan add 10,99', 'switchport trunk allowed vlan add 10,99')],
  answer:{ ASW1:['enable', 'conf t', 'int g0/1', 'switchport trunk allowed vlan add 10,99', 'end'] } });

add({ id:'v5', mod:'vlan', devs:['DSW1'], preset:merge(LV.addr, { DSW1:[P.DSWtrunk], ASW1:[P.ASWvlan, P.ASWtrunk] }),
  title:H('三层交换机 SVI 路由', 'Inter-VLAN routing with SVIs'),
  story:H('PC1 (VLAN 10) 和 PC2 (VLAN 20) 的网关是 .1。在 DSW1 上建 SVI 并开启 ip routing，让两个 VLAN 互通。',
          'PC1 (VLAN 10) and PC2 (VLAN 20) use .1 as gateway. Build SVIs on DSW1 and turn on ip routing so the VLANs can talk.'),
  checks:[
    { t:H('interface vlan 10 = 192.168.10.1/24 且 up', 'interface vlan 10 = 192.168.10.1/24 and up'), f:q => { const i = q.dev('DSW1').ifs.Vlan10; return !!i && i.ip === '192.168.10.1' && q.up('DSW1','Vlan10'); } },
    { t:H('interface vlan 20 = 192.168.20.1/24 且 up', 'interface vlan 20 = 192.168.20.1/24 and up'), f:q => { const i = q.dev('DSW1').ifs.Vlan20; return !!i && i.ip === '192.168.20.1' && q.up('DSW1','Vlan20'); } },
    { t:H('ip routing 已开启', 'ip routing is on'), f:q => q.dev('DSW1').iprouting },
    { t:H('PC1 能 ping 通 PC2', 'PC1 can ping PC2'), f:q => q.ping('PC1','192.168.20.20') },
  ],
  hints:[H('interface vlan 10 → ip address 192.168.10.1 255.255.255.0 → no shutdown', 'interface vlan 10 → ip address 192.168.10.1 255.255.255.0 → no shutdown'), H('SVI 只有在该 VLAN 有 up 的端口时才 up', 'An SVI is up only if a port in that VLAN is up'), H('ip routing（3560 默认关闭）', 'ip routing (off by default on a 3560)')],
  answer:{ DSW1:['enable', 'conf t', 'ip routing', 'int vlan 10', 'ip address 192.168.10.1 255.255.255.0', 'no shut', 'int vlan 20', 'ip address 192.168.20.1 255.255.255.0', 'no shut', 'end'] } });

add({ id:'v6', mod:'vlan', devs:['R1','DSW1'], preset:{ R1:[P.R1host], DSW1:[W('hostname DSW1', 'no ip domain-lookup', 'vlan 10', 'vlan 20', 'vlan 99', 'interface g0/1', 'switchport trunk encapsulation dot1q', 'switchport mode trunk', 'switchport trunk native vlan 99', 'switchport trunk allowed vlan 10,20,99', 'interface g0/2', 'switchport trunk encapsulation dot1q', 'switchport mode trunk')], ASW1:[P.ASWvlan, P.ASWtrunk] },
  title:H('单臂路由 (ROAS)', 'Router on a stick'),
  story:H('这次 DSW1 只做二层，G0/2 是到 R1 的 trunk。在 R1 G0/0 上用子接口为 VLAN 10、20 做网关（.1），让 PC1 和 PC2 互通。',
          'This time DSW1 is Layer 2 only and G0/2 is a trunk to R1. Use subinterfaces on R1 G0/0 as the .1 gateways for VLAN 10 and 20 so PC1 and PC2 can talk.'),
  checks:[
    { t:H('G0/0.10：dot1Q 10，192.168.10.1/24', 'G0/0.10: dot1Q 10, 192.168.10.1/24'), f:q => { const i = q.dev('R1').ifs['GigabitEthernet0/0.10']; return !!i && i.dot1q && i.dot1q.vid === 10 && i.ip === '192.168.10.1'; } },
    { t:H('G0/0.20：dot1Q 20，192.168.20.1/24', 'G0/0.20: dot1Q 20, 192.168.20.1/24'), f:q => { const i = q.dev('R1').ifs['GigabitEthernet0/0.20']; return !!i && i.dot1q && i.dot1q.vid === 20 && i.ip === '192.168.20.1'; } },
    { t:H('物理口 G0/0 已 no shutdown', 'Physical G0/0 is no shutdown'), f:q => !q.ifc('R1','GigabitEthernet0/0').shut },
    { t:H('PC1 能 ping 通 PC2', 'PC1 can ping PC2'), f:q => q.ping('PC1','192.168.20.20') },
  ],
  hints:[H('interface g0/0 → no shutdown（子接口跟随物理口）', 'interface g0/0 → no shutdown (subinterfaces follow the physical port)'), H('interface g0/0.10 → encapsulation dot1Q 10 → ip address …', 'interface g0/0.10 → encapsulation dot1Q 10 → ip address …'), H('先 encapsulation 再 ip address，顺序反了会报错', 'encapsulation first, then ip address — the other order is rejected')],
  answer:{ R1:['enable', 'conf t', 'int g0/0', 'no shut', 'int g0/0.10', 'encapsulation dot1Q 10', 'ip address 192.168.10.1 255.255.255.0', 'int g0/0.20', 'encapsulation dot1Q 20', 'ip address 192.168.20.1 255.255.255.0', 'end'] } });

// ===== STP
add({ id:'t1', mod:'stp', devs:['DSW1','ASW1'], preset:LV.campus,
  title:H('Rapid PVST+ 与根桥', 'Rapid PVST+ and the root bridge'),
  story:H('两台交换机都改用 rapid-pvst，并让 DSW1 成为 VLAN 10、20、99 的根桥（不要依赖 MAC 地址碰运气）。',
          'Switch both switches to rapid-pvst and make DSW1 the root for VLANs 10, 20 and 99 (do not rely on MAC-address luck).'),
  checks:[
    { t:H('DSW1 和 ASW1 都是 rapid-pvst', 'DSW1 and ASW1 run rapid-pvst'), f:q => q.dev('DSW1').stp.mode === 'rapid-pvst' && q.dev('ASW1').stp.mode === 'rapid-pvst' },
    { t:H('DSW1 是 VLAN 10/20/99 根桥', 'DSW1 is root for VLAN 10/20/99'), f:q => [10, 20, 99].every(v => q.stpRoot(v) === 'DSW1') },
    { t:H('DSW1 的优先级被明确配置', 'DSW1 priority is set explicitly'), f:q => [10, 20, 99].every(v => q.dev('DSW1').stp.prio[v] !== undefined) },
  ],
  hints:[H('spanning-tree mode rapid-pvst', 'spanning-tree mode rapid-pvst'), H('spanning-tree vlan 10,20,99 root primary', 'spanning-tree vlan 10,20,99 root primary'), H('或 priority 4096 / 24576（必须是 4096 的倍数）', 'or priority 4096 / 24576 (a multiple of 4096)')],
  answer:{ DSW1:['enable', 'conf t', 'spanning-tree mode rapid-pvst', 'spanning-tree vlan 10,20,99 root primary', 'end'], ASW1:['enable', 'conf t', 'spanning-tree mode rapid-pvst', 'end'] } });

add({ id:'t2', mod:'stp', devs:['ASW1'], preset:LV.campus,
  title:H('PortFast 与 BPDU Guard', 'PortFast and BPDU Guard'),
  story:H('ASW1 的 Fa0/1-2 接的是 PC，用 interface range 一次性开启 PortFast 和 BPDU Guard。千万别在上联 G0/1 上开 BPDU Guard——试试看会发生什么，再修回来。',
          'ASW1 Fa0/1-2 connect to PCs. Use interface range to enable PortFast and BPDU Guard on both at once. Never enable BPDU Guard on uplink G0/1 — try it, see what happens, then fix it.'),
  checks:[
    { t:H('Fa0/1、Fa0/2 PortFast', 'PortFast on Fa0/1 and Fa0/2'), f:q => ['FastEthernet0/1','FastEthernet0/2'].every(n => q.ifc('ASW1', n).pf) },
    { t:H('Fa0/1、Fa0/2 BPDU Guard', 'BPDU Guard on Fa0/1 and Fa0/2'), f:q => ['FastEthernet0/1','FastEthernet0/2'].every(n => q.ifc('ASW1', n).bg) },
    { t:H('上联 G0/1 正常（未 err-disabled）', 'Uplink G0/1 is healthy (not err-disabled)'), f:q => q.up('ASW1','GigabitEthernet0/1') && !q.ifc('ASW1','GigabitEthernet0/1').bg },
  ],
  hints:[H('interface range fa0/1 - 2', 'interface range fa0/1 - 2'), H('spanning-tree portfast · spanning-tree bpduguard enable', 'spanning-tree portfast · spanning-tree bpduguard enable'), H('err-disabled 恢复：去掉 bpduguard 后 shutdown → no shutdown', 'Recover err-disabled: remove bpduguard, then shutdown → no shutdown')],
  answer:{ ASW1:['enable', 'conf t', 'interface range fa0/1 - 2', 'spanning-tree portfast', 'spanning-tree bpduguard enable', 'end'] } });

// ===== CDP / LLDP
add({ id:'c1', mod:'cdp', devs:['R1','DSW1'], preset:LV.routed,
  title:H('CDP 与 LLDP', 'CDP and LLDP'),
  story:H('R1 G0/1 朝向运营商，不应该把设备信息发出去：只在这个接口关掉 CDP。另外在 R1 和 DSW1 上开启 LLDP，并用 show lldp neighbors 看到对方。',
          'R1 G0/1 faces the ISP and must not leak device details: turn CDP off on that interface only. Also enable LLDP on R1 and DSW1 and see each other with show lldp neighbors.'),
  checks:[
    { t:H('R1 G0/1 no cdp enable', 'R1 G0/1 no cdp enable'), f:q => !q.ifc('R1','GigabitEthernet0/1').cdp },
    { t:H('R1 全局 CDP 仍开启', 'CDP still on globally on R1'), f:q => q.dev('R1').cdp },
    { t:H('R1 通过 LLDP 看到 DSW1', 'R1 sees DSW1 via LLDP'), f:q => q.lldp('R1').some(n => n.name === 'DSW1') },
  ],
  hints:[H('interface g0/1 → no cdp enable', 'interface g0/1 → no cdp enable'), H('lldp run（两台都要）', 'lldp run (on both)'), H('show cdp neighbors / show lldp neighbors', 'show cdp neighbors / show lldp neighbors')],
  answer:{ R1:['enable', 'conf t', 'int g0/1', 'no cdp enable', 'exit', 'lldp run', 'end'], DSW1:['enable', 'conf t', 'lldp run', 'end'] } });

// ===== static routing
add({ id:'r1', mod:'static', devs:['R1','R2','DSW1'], preset:LV.campus,
  title:H('静态路由与默认路由', 'Static and default routes'),
  story:H('地址都配好了，但还没有任何路由。让 PC1 能 ping 通 PC3 (192.168.2.10)。提示：去程和回程都要有路由。',
          'Every address is configured but there are no routes yet. Make PC1 reach PC3 (192.168.2.10). Remember: routes are needed both ways.'),
  checks:[
    { t:H('DSW1 有默认路由', 'DSW1 has a default route'), f:q => q.hasRoute('DSW1','0.0.0.0',0) },
    { t:H('R1 知道 192.168.2.0/24 和 192.168.10.0/24', 'R1 knows 192.168.2.0/24 and 192.168.10.0/24'), f:q => q.hasRoute('R1','192.168.2.0',24) && q.hasRoute('R1','192.168.10.0',24) },
    { t:H('PC1 能 ping 通 PC3', 'PC1 can ping PC3'), f:q => q.ping('PC1','192.168.2.10') },
  ],
  hints:[H('DSW1：ip route 0.0.0.0 0.0.0.0 10.0.0.1', 'DSW1: ip route 0.0.0.0 0.0.0.0 10.0.0.1'), H('R1：ip route 192.168.2.0 255.255.255.0 10.0.12.2，再加到 192.168.10.0 的', 'R1: ip route 192.168.2.0 255.255.255.0 10.0.12.2, plus one to 192.168.10.0'), H('R2：ip route 0.0.0.0 0.0.0.0 10.0.12.1', 'R2: ip route 0.0.0.0 0.0.0.0 10.0.12.1')],
  answer:{ DSW1:['enable', 'conf t', 'ip route 0.0.0.0 0.0.0.0 10.0.0.1', 'end'], R1:['enable', 'conf t', 'ip route 192.168.2.0 255.255.255.0 10.0.12.2', 'ip route 192.168.10.0 255.255.255.0 10.0.0.2', 'end'], R2:['enable', 'conf t', 'ip route 0.0.0.0 0.0.0.0 10.0.12.1', 'end'] } });

add({ id:'r2', mod:'static', devs:['R1'], fault:true, preset:merge(LV.campus, { R1:[W('ip route 192.168.10.0 255.255.255.0 10.0.0.2', 'ip route 192.168.20.0 255.255.255.0 10.0.0.2', 'ip route 192.168.2.0 255.255.255.0 10.0.12.5')], R2:[P.R2static], DSW1:[P.DSWstatic] }),
  title:H('故障：路由不见了', 'Fault: the route is missing'),
  story:H('R1 上明明写了到 192.168.2.0/24 的静态路由，show ip route 里却没有，PC1 也到不了 PC3。为什么？修好它。',
          'R1 has a static route to 192.168.2.0/24 in its config, yet show ip route does not list it and PC1 cannot reach PC3. Why? Fix it.'),
  checks:[
    { t:H('R1 路由表里有 S 192.168.2.0/24', 'R1 routing table shows S 192.168.2.0/24'), f:q => q.hasRoute('R1','192.168.2.0',24,'S') },
    { t:H('错误的那条已删除', 'The wrong route is removed'), f:q => !q.dev('R1').routes.some(r => r.nh === '10.0.12.5') },
    { t:H('PC1 能 ping 通 PC3', 'PC1 can ping PC3'), f:q => q.ping('PC1','192.168.2.10') },
  ],
  hints:[H('show run | include ip route 对比 show ip route', 'Compare show run | include ip route with show ip route'), H('下一跳必须在直连网段里：10.0.12.5 不在 10.0.12.0/30', 'The next hop must be on a connected subnet: 10.0.12.5 is not in 10.0.12.0/30'), H('no ip route … 10.0.12.5，再加 10.0.12.2', 'no ip route … 10.0.12.5, then add 10.0.12.2')],
  answer:{ R1:['enable', 'conf t', 'no ip route 192.168.2.0 255.255.255.0 10.0.12.5', 'ip route 192.168.2.0 255.255.255.0 10.0.12.2', 'end'] } });

// ===== OSPF
const OSPF_ALL = { R1:[W('router ospf 1', 'router-id 1.1.1.1', 'network 10.0.0.0 0.0.0.3 area 0', 'network 10.0.12.0 0.0.0.3 area 0')],
  R2:[W('router ospf 1', 'router-id 2.2.2.2', 'network 10.0.12.0 0.0.0.3 area 0', 'network 192.168.2.0 0.0.0.255 area 0')],
  DSW1:[W('router ospf 1', 'router-id 3.3.3.3', 'network 10.0.0.0 0.0.0.3 area 0', 'network 192.168.0.0 0.0.255.255 area 0')] };
add({ id:'o1', mod:'ospf', devs:['R1','R2','DSW1'], preset:LV.campus,
  title:H('单区域 OSPF', 'Single-area OSPF'),
  story:H('不用静态路由，用 OSPF 进程 1、area 0 把 R1、R2、DSW1 连起来。router-id 分别用 1.1.1.1 / 2.2.2.2 / 3.3.3.3。目标：PC1 能 ping 通 PC3。',
          'No static routes this time: join R1, R2 and DSW1 with OSPF process 1, area 0. Router IDs 1.1.1.1 / 2.2.2.2 / 3.3.3.3. Goal: PC1 reaches PC3.'),
  checks:[
    { t:H('R1 有两个 FULL 邻居', 'R1 has two FULL neighbors'), f:q => q.nbrs('R1').length === 2 },
    { t:H('router-id 按要求设置', 'Router IDs set as required'), f:q => q.rid('R1') === '1.1.1.1' && q.rid('R2') === '2.2.2.2' && q.rid('DSW1') === '3.3.3.3' },
    { t:H('R2 有 O 192.168.10.0/24', 'R2 has O 192.168.10.0/24'), f:q => q.hasRoute('R2','192.168.10.0',24,'O') },
    { t:H('PC1 能 ping 通 PC3', 'PC1 can ping PC3'), f:q => q.ping('PC1','192.168.2.10') },
  ],
  hints:[H('router ospf 1 → router-id 1.1.1.1', 'router ospf 1 → router-id 1.1.1.1'), H('network 10.0.0.0 0.0.0.3 area 0（通配符掩码！）', 'network 10.0.0.0 0.0.0.3 area 0 (wildcard mask!)'), H('或在接口下 ip ospf 1 area 0 · 验证：show ip ospf neighbor', 'or ip ospf 1 area 0 on the interface · verify: show ip ospf neighbor')],
  answer:{ R1:OSPF_ALL.R1[0], R2:OSPF_ALL.R2[0], DSW1:OSPF_ALL.DSW1[0] } });

add({ id:'o2', mod:'ospf', devs:['R1','DSW1'], preset:merge(LV.campus, OSPF_ALL),
  title:H('被动接口与默认路由下发', 'Passive interfaces and default-information'),
  story:H('OSPF 已经跑起来了。1) DSW1 的 VLAN SVI 上没有路由器，别往那里发 Hello；2) R1 有一条指向 ISP 的默认路由，用 OSPF 把它通告给全网。',
          'OSPF is running. 1) No routers live on DSW1 VLAN SVIs, so stop sending Hellos there. 2) Give R1 a default route to the ISP and advertise it into OSPF.'),
  checks:[
    { t:H('DSW1 Vlan10/20/99 是 passive', 'DSW1 Vlan10/20/99 are passive'), f:q => { const o = q.dev('DSW1').ospf; return ['Vlan10','Vlan20','Vlan99'].every(n => o.pdef ? !o.nopass.includes(n) : o.passive.includes(n)); } },
    { t:H('DSW1 与 R1 的邻居关系仍然 FULL', 'DSW1 ↔ R1 adjacency still FULL'), f:q => q.nbrs('DSW1').includes('1.1.1.1') },
    { t:H('R1 有静态默认路由', 'R1 has a static default route'), f:q => q.hasRoute('R1','0.0.0.0',0,'S') },
    { t:H('DSW1 学到 O*E2 默认路由', 'DSW1 learns an O*E2 default'), f:q => q.hasRoute('DSW1','0.0.0.0',0,'O') },
  ],
  hints:[H('DSW1：passive-interface vlan 10（别把 G0/2 也设成 passive）', 'DSW1: passive-interface vlan 10 (do not make G0/2 passive)'), H('也可以 passive-interface default + no passive-interface g0/2', 'or passive-interface default + no passive-interface g0/2'), H('R1：ip route 0.0.0.0 0.0.0.0 203.0.113.1 → router ospf 1 → default-information originate', 'R1: ip route 0.0.0.0 0.0.0.0 203.0.113.1 → router ospf 1 → default-information originate')],
  answer:{ DSW1:['enable', 'conf t', 'router ospf 1', 'passive-interface vlan 10', 'passive-interface vlan 20', 'passive-interface vlan 99', 'end'], R1:['enable', 'conf t', 'ip route 0.0.0.0 0.0.0.0 203.0.113.1', 'router ospf 1', 'default-information originate', 'end'] } });

add({ id:'o3', mod:'ospf', devs:['R1','R2'], fault:true, preset:merge(LV.campus, { R1:OSPF_ALL.R1, DSW1:OSPF_ALL.DSW1, R2:[W('router ospf 1', 'router-id 2.2.2.2', 'network 10.0.12.0 0.0.0.3 area 1', 'network 192.168.2.0 0.0.0.255 area 0')] }),
  title:H('故障：R1 和 R2 没有邻居', 'Fault: R1 and R2 never become neighbors'),
  story:H('R1 和 R2 之间链路是通的（能 ping），但 show ip ospf neighbor 里没有对方。找出 Hello 里哪个参数不匹配，修好它。',
          'The R1–R2 link works (ping succeeds), yet neither router lists the other in show ip ospf neighbor. Find which Hello parameter mismatches and fix it.'),
  checks:[
    { t:H('R1 与 R2 邻居 FULL', 'R1 and R2 are FULL neighbors'), f:q => q.nbrs('R1').includes('2.2.2.2') },
    { t:H('PC1 能 ping 通 PC3', 'PC1 can ping PC3'), f:q => q.ping('PC1','192.168.2.10') },
  ],
  hints:[H('show ip ospf interface brief 两边对比 Area 列', 'Compare the Area column of show ip ospf interface brief on both'), H('同一链路两端的 area 必须相同', 'Both ends of a link must be in the same area'), H('R2：no network 10.0.12.0 0.0.0.3 area 1 → network … area 0', 'R2: no network 10.0.12.0 0.0.0.3 area 1 → network … area 0')],
  answer:{ R2:['enable', 'conf t', 'router ospf 1', 'no network 10.0.12.0 0.0.0.3 area 1', 'network 10.0.12.0 0.0.0.3 area 0', 'end'] } });

// ===== NAT
add({ id:'n1', mod:'nat', devs:['R1','DSW1'], preset:LV.routed,
  title:H('PAT（NAT overload）', 'PAT (NAT overload)'),
  story:H('ISP 不认识私网地址，所以现在 PC1 ping 不通 8.8.8.8。在 R1 上把 192.168.0.0/16 用 G0/1 的地址做 PAT，然后从 DSW1 用 ping 8.8.8.8 source vlan 10 验证，再看 show ip nat translations。',
          'The ISP has no route back to private addresses, so PC1 cannot ping 8.8.8.8. On R1, PAT 192.168.0.0/16 to G0/1\'s address, verify from DSW1 with ping 8.8.8.8 source vlan 10, then look at show ip nat translations.'),
  checks:[
    { t:H('ACL 1 匹配 192.168.0.0/16', 'ACL 1 matches 192.168.0.0/16'), f:q => (q.dev('R1').acl[1] || []).some(e => e.act === 'permit' && e.net === '192.168.0.0' && e.wild === '0.0.255.255') },
    { t:H('G0/0 inside，G0/1 outside', 'G0/0 inside, G0/1 outside'), f:q => q.ifc('R1','GigabitEthernet0/0').nat === 'inside' && q.ifc('R1','GigabitEthernet0/1').nat === 'outside' },
    { t:H('ip nat inside source list 1 interface g0/1 overload', 'ip nat inside source list 1 interface g0/1 overload'), f:q => q.dev('R1').natRules.some(r => r.type === 'list' && r.ovl && r.ifn === 'GigabitEthernet0/1') },
    { t:H('PC1 能 ping 通 8.8.8.8', 'PC1 can ping 8.8.8.8'), f:q => q.ping('PC1','8.8.8.8') },
    { t:H('你在 DSW1 上 ping 成功过 8.8.8.8', 'You pinged 8.8.8.8 from DSW1 successfully'), f:q => q.pinged('DSW1','8.8.8.8') },
  ],
  hints:[H('access-list 1 permit 192.168.0.0 0.0.255.255', 'access-list 1 permit 192.168.0.0 0.0.255.255'), H('int g0/0 → ip nat inside · int g0/1 → ip nat outside', 'int g0/0 → ip nat inside · int g0/1 → ip nat outside'), H('ip nat inside source list 1 interface g0/1 overload', 'ip nat inside source list 1 interface g0/1 overload')],
  answer:{ R1:['enable', 'conf t', 'access-list 1 permit 192.168.0.0 0.0.255.255', 'int g0/0', 'ip nat inside', 'int g0/1', 'ip nat outside', 'exit', 'ip nat inside source list 1 interface g0/1 overload', 'end'], DSW1:['enable', 'ping 8.8.8.8 source vlan 10'] } });

add({ id:'n2', mod:'nat', devs:['R1'], preset:merge(LV.routed, { R1:[W('interface g0/1', 'ip nat outside')] }),
  title:H('静态 NAT', 'Static NAT'),
  story:H('PC3 (192.168.2.10) 是对外服务器，要固定映射到公网 203.0.113.5。R1 G0/1 已经是 ip nat outside，但到 R2 的 G0/2 还没设 inside。',
          'PC3 (192.168.2.10) is a public server and needs a fixed mapping to 203.0.113.5. R1 G0/1 is already ip nat outside, but G0/2 toward R2 is not inside yet.'),
  checks:[
    { t:H('静态映射 192.168.2.10 ↔ 203.0.113.5', 'Static mapping 192.168.2.10 ↔ 203.0.113.5'), f:q => q.dev('R1').natRules.some(r => r.type === 'static' && r.local === '192.168.2.10' && r.global === '203.0.113.5') },
    { t:H('G0/2 ip nat inside', 'G0/2 ip nat inside'), f:q => q.ifc('R1','GigabitEthernet0/2').nat === 'inside' },
    { t:H('PC3 能 ping 通 8.8.8.8', 'PC3 can ping 8.8.8.8'), f:q => q.ping('PC3','8.8.8.8') },
  ],
  hints:[H('ip nat inside source static 192.168.2.10 203.0.113.5', 'ip nat inside source static 192.168.2.10 203.0.113.5'), H('interface g0/2 → ip nat inside', 'interface g0/2 → ip nat inside'), H('show ip nat translations 会一直显示静态条目', 'show ip nat translations always lists static entries')],
  answer:{ R1:['enable', 'conf t', 'ip nat inside source static 192.168.2.10 203.0.113.5', 'int g0/2', 'ip nat inside', 'end'] } });

add({ id:'n3', mod:'nat', devs:['R1'], fault:true, preset:merge(LV.routed, { R1:[W('access-list 1 permit 192.168.0.0 0.0.255.255', 'interface g0/0', 'ip nat outside', 'interface g0/1', 'ip nat inside', 'exit', 'ip nat inside source list 1 interface g0/1 overload')] }),
  title:H('故障：NAT 配了却不翻译', 'Fault: NAT is configured but never translates'),
  story:H('PAT 的每一行看起来都对，可 show ip nat translations 永远是空的，PC1 也上不了网。仔细看接口。',
          'Every PAT line looks right, yet show ip nat translations stays empty and PC1 cannot get out. Look closely at the interfaces.'),
  checks:[
    { t:H('G0/0 inside，G0/1 outside', 'G0/0 inside, G0/1 outside'), f:q => q.ifc('R1','GigabitEthernet0/0').nat === 'inside' && q.ifc('R1','GigabitEthernet0/1').nat === 'outside' },
    { t:H('PC1 能 ping 通 8.8.8.8', 'PC1 can ping 8.8.8.8'), f:q => q.ping('PC1','8.8.8.8') },
  ],
  hints:[H('show run | section interface 或 show ip nat statistics 的思路：谁是 inside？', 'show run | section interface — which side is inside?'), H('inside = 私网那边，outside = 运营商那边', 'inside = the private side, outside = the ISP side')],
  answer:{ R1:['enable', 'conf t', 'int g0/0', 'ip nat inside', 'int g0/1', 'ip nat outside', 'end'] } });

// ===== port security
add({ id:'p1', mod:'ps', devs:['ASW1'], preset:LV.campus,
  title:H('端口安全', 'Port security'),
  story:H('ASW1 Fa0/1（PC1）：最多 2 个 MAC，违规时 restrict（丢包+计数，不关口），并用 sticky 把学到的 MAC 写进配置。',
          'ASW1 Fa0/1 (PC1): at most 2 MACs, violation restrict (drop and count, keep the port up), and sticky learning so the MAC lands in the config.'),
  checks:[
    { t:H('Fa0/1 port-security 已启用', 'Port security enabled on Fa0/1'), f:q => q.ifc('ASW1','FastEthernet0/1').ps.on },
    { t:H('maximum 2', 'maximum 2'), f:q => q.ifc('ASW1','FastEthernet0/1').ps.max === 2 },
    { t:H('violation restrict', 'violation restrict'), f:q => q.ifc('ASW1','FastEthernet0/1').ps.viol === 'restrict' },
    { t:H('sticky 学到了 PC1 的 MAC', 'Sticky learned PC1\'s MAC'), f:q => q.ifc('ASW1','FastEthernet0/1').ps.macs.some(m => m.sticky) },
  ],
  hints:[H('端口必须是 switchport mode access（动态端口会被拒绝）', 'The port must be switchport mode access (dynamic ports are rejected)'), H('switchport port-security → maximum 2 → violation restrict', 'switchport port-security → maximum 2 → violation restrict'), H('switchport port-security mac-address sticky · show port-security interface fa0/1', 'switchport port-security mac-address sticky · show port-security interface fa0/1')],
  answer:{ ASW1:['enable', 'conf t', 'int fa0/1', 'switchport port-security', 'switchport port-security maximum 2', 'switchport port-security violation restrict', 'switchport port-security mac-address sticky', 'end'] } });

// ---------------------------------------------------------------- module index (matches the site's topic pages)
const MODS = [
  { id:'basic', zh:'基础操作', en:'Basics' },
  { id:'sec', zh:'设备安全 · SSH', en:'Device security · SSH' },
  { id:'vlan', zh:'VLAN · Trunk', en:'VLAN · Trunk' },
  { id:'stp', zh:'STP', en:'STP' },
  { id:'cdp', zh:'CDP · LLDP', en:'CDP · LLDP' },
  { id:'static', zh:'静态路由', en:'Static routing' },
  { id:'ospf', zh:'OSPF', en:'OSPF' },
  { id:'nat', zh:'NAT', en:'NAT' },
  { id:'ps', zh:'端口安全', en:'Port security' },
];
const FREE = { id:'free', devs:['R1','R2','DSW1','ASW1'], preset:LV.addr };
const api = { MISSIONS:M, MODS, FREE, LV, build };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CLIM = api;
})(typeof window !== 'undefined' ? window : globalThis);
