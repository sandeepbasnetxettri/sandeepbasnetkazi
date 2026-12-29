(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const canvas = $('#gameCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const loading = $('#loadingScreen');
  const loadingBar = $('#loadingBar');
  const STORE_KEY = 'neonRift.save.v1';
  const MAX_LEVEL = 50;
  const DIFFICULTIES = {
    easy: { name: 'Guided', timeScale: 1.28, speedScale: .78, shardOffset: -1, spawnScale: 1.3 },
    medium: { name: 'Standard', timeScale: 1, speedScale: 1, shardOffset: 0, spawnScale: 1 },
    hard: { name: 'Overrun', timeScale: .82, speedScale: 1.24, shardOffset: 1, spawnScale: .78 }
  };
  const LEVEL_BANDS = [
    [1,5,'Very Easy'],[6,7,'Normal'],[8,9,'Medium'],[10,10,'Hard Boss'],
    [11,19,'Hard'],[20,20,'Hard Boss'],[21,29,'Very Hard'],[30,30,'Very Hard Boss'],
    [31,39,'Extreme'],[40,40,'Extreme Boss'],[41,49,'Insane / Nightmare'],[50,50,'Ultimate Nightmare']
  ];
  const THEMES = [
    ['Blue Hour',190],['Violet Drift',263],['Solar Flare',32],['Deep Current',205],['Wild Signal',142],
    ['Rose Nebula',326],['Amber Dusk',43],['Glacier Ring',184],['Redshift',4],['Ghost Light',228]
  ];
  const ENEMY_PATTERNS = ['Pursuit','Zigzag','Flank','Orbit','Ambush'];
  const MISSION_CYCLE = ['shards','bounty','beacons','survive','speedrun'];
  const SKINS = [
    ['default','Signal'],['ion','Ion'],['plasma','Plasma'],['solar','Solar'],['aurora','Aurora'],['void','Void'],['champion','Champion']
  ];

  const freshData = () => ({
    bestScore: 0, highScores: [], unlocked: 1, highestUnlockedLevel: 1, currentLevel: 1,
    completedLevels: [], starsByLevel: {}, achievements: [], totalCoins: 0, totalScore: 0,
    rewards: [], unlockedSkins: ['default'], selectedSkin: 'default', difficulty: 'medium', gameCompletions: 0, save: null,
    settings: { sound: true, music: true, effects: true, reducedMotion: false }
  });
  function readData() {
    try {
      const value = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (!value || typeof value !== 'object') return freshData();
      const base = freshData();
      const unlocked = Math.max(1, Math.min(MAX_LEVEL, Number(value.unlocked ?? value.highestUnlockedLevel) || 1));
      const legacyCompleted=!Array.isArray(value.completedLevels)&&unlocked>1?Array.from({length:unlocked-1},(_,i)=>i+1):[];
      const completedLevels = [...new Set((Array.isArray(value.completedLevels) ? value.completedLevels : legacyCompleted).map(Number))].filter(n => n >= 1 && n <= MAX_LEVEL);
      const starsByLevel = {};
      if (value.starsByLevel && typeof value.starsByLevel === 'object') {
        for (const [level, stars] of Object.entries(value.starsByLevel)) if (+level >= 1 && +level <= MAX_LEVEL) starsByLevel[level] = Math.max(0, Math.min(3, Number(stars) || 0));
      }
      if(!Array.isArray(value.completedLevels))for(const level of legacyCompleted)starsByLevel[level]=Math.max(1,starsByLevel[level]||0);
      return {
        ...base, ...value,
        unlocked, highestUnlockedLevel: unlocked,
        currentLevel: Math.max(1, Math.min(unlocked, Number(value.currentLevel) || unlocked)),
        completedLevels, starsByLevel,
        totalCoins: Math.max(0, Number(value.totalCoins) || 0), totalScore: Math.max(0, Number(value.totalScore) || 0),
        rewards: Array.isArray(value.rewards) ? value.rewards : [],
        unlockedSkins: Array.isArray(value.unlockedSkins) ? [...new Set(['default', ...value.unlockedSkins])] : ['default'],
        selectedSkin: value.selectedSkin || 'default',
        difficulty: DIFFICULTIES[value.difficulty] ? value.difficulty : 'medium',
        gameCompletions: Number(value.gameCompletions) || 0,
        highScores: Array.isArray(value.highScores) ? value.highScores : [],
        achievements: Array.isArray(value.achievements) ? value.achievements : [],
        settings: { ...base.settings, ...(value.settings || {}) }
      };
    } catch { return freshData(); }
  }
  const data = readData();
  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch { /* Storage can be unavailable in private browsing. */ }
    updateMenuInfo();
  }

  const game = {
    mode: 'menu', level: 1, selectedLevel: 1, levelRange: 'all', difficulty: data.difficulty || 'medium', spec: null,
    score: 0, health: 3, time: 90, runTime: 0, levelElapsed: 0, levelStartScore: 0,
    shards: [], collected: 0, totalCollected: 0, enemies: [], obstacles: [], particles: [], beacons: [], bonusItems: [], powerups: [], projectiles: [],
    kills: 0, bonusCollected: 0, coinsThisRun: 0, bossDefeated: false,
    stars: [], trail: [], player: { x: 0, y: 0, vx: 0, vy: 0, invulnerable: 0, dash: 0, dashCooldown: 0, pulseCooldown: 0, dashX: 1, dashY: 0 },
    spawnClock: 0, elapsed: 0, lastSave: 0, shake: 0, W: 0, H: 0, dpr: 1, lastFrame: 0, toastTimer: 0,
    input: { x: 0, y: 0 }, pointer: { active: false, id: null, x: 0, y: 0 }
  };
  const keys = new Set();
  let musicTimer = null;
  let audioContext = null;
  let masterGain = null;
  let musicGain = null;
  let musicStep = 0;
  let musicTrack = null;
  let animationFrameId = null;
  let animationRunning = false;
  let exitConfirmOpen = false;
  let exitReturnMode = 'menu';

  function startRenderLoop() {
    if (animationRunning) return;
    animationRunning = true;
    game.lastFrame = performance.now();
    animationFrameId = requestAnimationFrame(render);
  }
  function stopRenderLoop() {
    animationRunning = false;
    if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }

  function levelBand(level) { return LEVEL_BANDS.find(([from,to]) => level >= from && level <= to)?.[2] || 'Very Easy'; }
  function makeLevelSpec(level) {
    const diff = DIFFICULTIES[game.difficulty] || DIFFICULTIES.medium;
    const milestone = level === 50 ? 'final' : ([10,20,30,40].includes(level) ? 'guardian' : null);
    const mission = milestone ? (milestone === 'final' ? 'final' : 'boss') : MISSION_CYCLE[(level - 1) % MISSION_CYCLE.length];
    const palette = THEMES[(level - 1) % THEMES.length];
    let theme = [`${palette[0]} ${String(level).padStart(2,'0')}`, (palette[1] + level * 7) % 360];
    const setPieceThemes={10:['Warden Gate',278],20:['Solstice Furnace',28],30:['Cobalt Deep',211],40:['Blood Orbit',345],50:['Event Horizon',7]};
    if(setPieceThemes[level])theme=setPieceThemes[level];
    const pattern = ENEMY_PATTERNS[(level * 3 + Math.floor(level / 4)) % ENEMY_PATTERNS.length];
    let time = Math.round((154 - level * 1.48) * diff.timeScale);
    const limited = !milestone && level % 10 === 5;
    if (mission === 'speedrun') time = Math.round(time * .82);
    if (limited) time = Math.round(time * .84);
    const shards = Math.max(3, Math.min(12, 3 + Math.floor(level * .17) + diff.shardOffset));
    const spec = {
      level, band: levelBand(level), mission, missionName: mission === 'final' ? 'Ultimate Challenge' : mission === 'boss' ? 'Guardian Encounter' : mission === 'shards' ? 'Shard Run' : mission === 'bounty' ? 'Hunter Bounty' : mission === 'beacons' ? 'Relay Activation' : mission === 'survive' ? 'Survival Window' : 'Limited Sprint',
      theme: theme[0], hue: theme[1], pattern, patternIndex: (level * 3 + Math.floor(level / 4)) % ENEMY_PATTERNS.length,
      time, targetTime: Math.round(time * (limited || mission === 'speedrun' ? .62 : .72)), shards,
      bounty: 1 + Math.min(8, Math.floor(level / 6)), beaconCount: 2 + Math.min(4, Math.floor(level / 10)),
      surviveTime: 10 + Math.floor(level * .65), bossHp: milestone === 'final' ? 18 : milestone ? 5 + Math.floor(level / 7) : 0,
      limited, milestone: Boolean(milestone), final: milestone === 'final',
      bonusCount: 1 + Math.min(3, Math.floor((level - 1) / 15)),
      rewardCoins: 8 + level * 2, powerup: (level <= 30 && level % 4 === 0) || Boolean(milestone),
      obstacleSeed: level * 7919 + 17
    };
    return spec;
  }

  // All sound is synthesized with Web Audio, so the game needs no downloaded assets.
  function ensureAudio() {
    if (audioContext) {
      if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
      return true;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;
    try {
      audioContext = new AudioCtor();
      masterGain = audioContext.createGain();
      masterGain.gain.value = .45;
      masterGain.connect(audioContext.destination);
      musicGain = audioContext.createGain();
      musicGain.gain.value = 0;
      musicGain.connect(masterGain);
      audioContext.resume().catch(() => {});
      return true;
    } catch { return false; }
  }
  function startMusic() {
    const finalTrack=Boolean(game.spec?.final),trackName=finalTrack?'final':'standard';
    if (!data.settings.music || !ensureAudio()) return;
    if(musicTimer&&musicTrack===trackName)return;
    if(musicTimer){window.clearInterval(musicTimer);musicTimer=null;}
    musicTrack=trackName;
    musicGain.gain.cancelScheduledValues(audioContext.currentTime);
    musicGain.gain.setTargetAtTime(.24, audioContext.currentTime, .35);
    const notes = finalTrack ? [0,7,10,12,7,3,10,14,12,10,7,3,5,10,14,17] : [0,7,3,10,5,12,3,7,0,10,5,14,3,7,12,5];
    const root = finalTrack ? 43.65 : 55;
    const playStep = () => {
      if (!audioContext || !data.settings.music || game.mode === 'menu' && document.hidden) return;
      const now = audioContext.currentTime;
      const step = musicStep++ % notes.length;
      const semitone = notes[step];
      const base = root * Math.pow(2, semitone / 12);
      const duration = finalTrack ? .4 : .52;
      const lead = audioContext.createOscillator();
      const leadEnv = audioContext.createGain();
      lead.type = finalTrack ? 'triangle' : 'sine'; lead.frequency.setValueAtTime(base * (finalTrack ? 1.5 : 2), now);
      leadEnv.gain.setValueAtTime(.0001, now); leadEnv.gain.exponentialRampToValueAtTime(finalTrack ? .095 : .085, now + .045); leadEnv.gain.exponentialRampToValueAtTime(.0001, now + duration);
      lead.connect(leadEnv); leadEnv.connect(musicGain); lead.start(now); lead.stop(now + duration + .02);
      if (step % 4 === 0) {
        const bass = audioContext.createOscillator(); const bassEnv = audioContext.createGain();
        bass.type = 'triangle'; bass.frequency.setValueAtTime(base / 2, now);
        bassEnv.gain.setValueAtTime(.0001, now); bassEnv.gain.exponentialRampToValueAtTime(.12, now + .035); bassEnv.gain.exponentialRampToValueAtTime(.0001, now + .58);
        bass.connect(bassEnv); bassEnv.connect(musicGain); bass.start(now); bass.stop(now + .6);
      }
    };
    playStep(); musicTimer = window.setInterval(playStep, finalTrack ? 330 : 430);
  }
  function stopMusic() {
    if (musicTimer) window.clearInterval(musicTimer);
    musicTimer = null;
    musicTrack = null;
    if (musicGain && audioContext) musicGain.gain.setTargetAtTime(0, audioContext.currentTime, .18);
  }
  function sound(type) {
    if (!data.settings.sound || !ensureAudio()) return;
    const now = audioContext.currentTime;
    const configs = {
      pickup: [690, 1050, .14, 'sine'], dash: [260, 680, .17, 'triangle'], hit: [160, 72, .24, 'sawtooth'],
      pulse: [380, 180, .26, 'sine'], level: [440, 880, .36, 'sine'], over: [260, 90, .48, 'triangle'],
      boss: [92, 620, .72, 'sawtooth'], milestone: [300, 920, .58, 'triangle'], coin: [780, 1240, .11, 'sine'],
      win: [523, 1046, .65, 'sine'], champion: [392, 1174, .9, 'sine'], ui: [420, 520, .06, 'sine']
    };
    const [start, end, length, wave] = configs[type] || configs.ui;
    const osc = audioContext.createOscillator(); const env = audioContext.createGain();
    osc.type = wave; osc.frequency.setValueAtTime(start, now); osc.frequency.exponentialRampToValueAtTime(Math.max(40, end), now + length);
    env.gain.setValueAtTime(.0001, now); env.gain.exponentialRampToValueAtTime(type === 'hit' ? .23 : .14, now + .012); env.gain.exponentialRampToValueAtTime(.0001, now + length);
    osc.connect(env); env.connect(masterGain); osc.start(now); osc.stop(now + length + .025);
  }

  // Canvas coordinates are CSS pixels; only the backing bitmap scales with devicePixelRatio.
  function setCanvasSize() {
    const oldW = game.W || window.innerWidth;
    const oldH = game.H || window.innerHeight;
    const appEl = $('#app');
    const siteHeader = document.querySelector('body > header');
    const headerHeight = siteHeader ? siteHeader.offsetHeight : 0;
    game.W = Math.max(320, appEl ? appEl.clientWidth : window.innerWidth);
    game.H = Math.max(420, (appEl ? appEl.clientHeight : window.innerHeight - headerHeight));
    game.dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(game.W * game.dpr); canvas.height = Math.round(game.H * game.dpr);
    canvas.style.width = `${game.W}px`; canvas.style.height = `${game.H}px`;
    ctx.setTransform(game.dpr, 0, 0, game.dpr, 0, 0);
    if (oldW && oldH && game.player.x) {
      const sx = game.W / oldW, sy = game.H / oldH;
      game.player.x *= sx; game.player.y *= sy; game.player.vx *= sx; game.player.vy *= sy;
      game.shards.forEach(o => { o.x *= sx; o.y *= sy; });
      game.enemies.forEach(o => { o.x *= sx; o.y *= sy; });
      game.particles.forEach(o => { o.x *= sx; o.y *= sy; });
      game.trail.forEach(o => { o.x *= sx; o.y *= sy; });
    }
    game.stars = Array.from({ length: Math.min(170, Math.floor(game.W * game.H / 6200)) }, () => ({ x: Math.random() * game.W, y: Math.random() * game.H, r: Math.random() * 1.15 + .25, a: Math.random() * .5 + .08, phase: Math.random() * 7 }));
    buildObstacles();
  }
  const px = (n) => n * game.W;
  const py = (n) => n * game.H;
  const playerRadius = () => Math.max(11, Math.min(16, game.W * .014));
  const crystalRadius = () => Math.max(8, Math.min(11, game.W * .009));
  const enemyRadius = () => Math.max(11, Math.min(15, game.W * .013));
  const enemySize = (enemy) => enemy.boss ? enemyRadius() * (enemy.final ? 2.15 : 1.8) : enemyRadius();
  function seededRandom(seed) {
    let value = seed >>> 0;
    return () => { value = (value + 0x6D2B79F5) >>> 0; let t = value; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function buildObstacles() {
    const layouts = [
      [[.32,.33,.15,.034],[.56,.63,.19,.036],[.57,.25,.035,.17],[.34,.68,.035,.17],[.74,.42,.11,.03]],
      [[.26,.26,.19,.034],[.54,.35,.035,.2],[.66,.7,.19,.035],[.37,.65,.035,.18],[.76,.27,.035,.13]],
      [[.31,.23,.17,.034],[.53,.48,.17,.034],[.69,.25,.035,.18],[.3,.67,.035,.18],[.68,.71,.16,.034]],
      [[.27,.33,.035,.2],[.4,.24,.17,.034],[.62,.37,.035,.22],[.48,.7,.2,.034],[.75,.68,.035,.15]],
      [[.27,.23,.14,.034],[.53,.27,.035,.17],[.65,.48,.15,.034],[.37,.65,.035,.2],[.57,.75,.19,.034],[.8,.32,.035,.14]]
    ];
    const layout = layouts[(game.level - 1) % layouts.length];
    const random = seededRandom(game.spec?.obstacleSeed || game.level * 7919);
    game.obstacles = layout.map(([x,y,w,h], i) => {
      const driftX = (random() - .5) * .065, driftY = (random() - .5) * .07;
      const stretch = .82 + random() * .38;
      return { x: px(Math.max(.22, Math.min(.79-w, x + driftX))), y: py(Math.max(.17, Math.min(.81-h, y + driftY))), w: Math.max(17, px(w * stretch)), h: Math.max(12, py(h * stretch)), phase: i * .8 + random() * 3 };
    });
    const extras = Math.min(6, Math.floor((game.level - 1) / 8));
    for (let i=0, tries=0; i<extras && tries<140;) {
      tries++;
      const x=px(.25+random()*.5),y=py(.2+random()*.6),w=px(.025+random()*.026),h=py(.03+random()*.04);
      const candidate={x,y,w,h,phase:random()*5};
      const nearSpawn=Math.hypot(x+w/2-px(.13),y+h/2-py(.5))<game.W*.15;
      const nearExit=Math.hypot(x+w/2-px(.87),y+h/2-py(.5))<game.W*.15;
      const overlap=game.obstacles.some(o=>x<o.x+o.w+12&&x+w+12>o.x&&y<o.y+o.h+12&&y+h+12>o.y);
      if(!nearSpawn&&!nearExit&&!overlap){game.obstacles.push(candidate);i++;}
    }
  }
  function randomOpenPoint(padding=24, occupied=[]) {
    for(let attempt=0;attempt<260;attempt++){
      const x=px(.12+Math.random()*.76),y=py(.15+Math.random()*.75);
      const blocked=game.obstacles.some(o=>circleRect(x,y,padding+10,o))||
        Math.hypot(x-px(.13),y-py(.5))<Math.max(game.W*.12,padding*2)||
        Math.hypot(x-px(.87),y-py(.5))<Math.max(game.W*.12,padding*2)||
        occupied.some(o=>Math.hypot(x-o.x,y-o.y)<(o.r||padding)*1.8);
      if(!blocked)return{x,y};
    }
    const x=px(.24+(occupied.length%4)*.16),y=py(.24+(Math.floor(occupied.length/4)%3)*.22);
    return{x,y};
  }
  function makeShardPositions(count) {
    const list=[];
    for(let i=0;i<count;i++){const point=randomOpenPoint(crystalRadius(),list);list.push({...point,r:crystalRadius(),phase:Math.random()*6,spin:Math.random()*6,alive:true});}
    return list;
  }
  function circleRect(cx, cy, r, o) {
    const qx = Math.max(o.x, Math.min(cx, o.x + o.w)), qy = Math.max(o.y, Math.min(cy, o.y + o.h));
    return (cx-qx)**2 + (cy-qy)**2 < r*r;
  }
  // Each sector rebuilds its arena; saved runs restore the current layout from normalized coordinates.
  function beginSector(restore = null) {
    startRenderLoop();
    game.spec = makeLevelSpec(game.level);
    buildObstacles();
    if(game.level>=41)game.health=Math.min(game.health,2);
    const needed = game.spec.shards;
    game.time = game.spec.time;
    game.collected = 0;
    game.player = { x: px(.13), y: py(.5), vx: 0, vy: 0, invulnerable: 0, dash: 0, dashCooldown: 0, pulseCooldown: 0, dashX: 1, dashY: 0, shield: 0, speedBoost: 0 };
    game.shards = makeShardPositions(needed);
    game.enemies = []; game.beacons=[]; game.bonusItems=[]; game.powerups=[]; game.projectiles=[];
    game.particles = []; game.trail = []; game.kills=0; game.bonusCollected=0; game.bossDefeated=false;
    game.spawnClock = game.spec.mission==='bounty' ? 1.5 : 4.2; game.elapsed = 0; game.levelElapsed=0; game.levelStartScore=game.score;
    const occupied=[...game.shards];
    for(let i=0;i<game.spec.bonusCount;i++){const point=randomOpenPoint(10,occupied);const item={...point,r:10,phase:Math.random()*5,alive:true};game.bonusItems.push(item);occupied.push(item);}
    if(game.spec.mission==='beacons')for(let i=0;i<game.spec.beaconCount;i++){const point=randomOpenPoint(15,occupied);const beacon={...point,r:14,active:false,phase:i*.9};game.beacons.push(beacon);occupied.push(beacon);}
    if(game.spec.powerup){const point=randomOpenPoint(15,occupied);game.powerups.push({...point,type:['shield','time','mend','surge'][(Math.floor(game.level/4)-1)%4],phase:0,alive:true});}
      const count = Math.max(1,Math.min(8, 1 + Math.floor(game.level / 8) + (game.difficulty==='hard'?1:0) - (game.difficulty==='easy'?1:0)));
    if (restore && Array.isArray(restore.shards) && !restore.pendingNext) {
      game.player.x = restore.player?.x * game.W || px(.13);
      game.player.y = restore.player?.y * game.H || py(.5);
      game.player.shield=restore.player?.shield||0;game.player.speedBoost=restore.player?.speedBoost||0;
      game.time = restore.time ?? game.time;
      game.collected = restore.collected || 0;
      game.shards = restore.shards.map(s => ({ x:s.x*game.W,y:s.y*game.H,phase:s.phase||0,spin:s.spin||0,alive:s.alive!==false }));
      game.enemies = (restore.enemies || []).map(e => ({...e,x:e.x*game.W,y:e.y*game.H,stun:e.stun||0,phase:e.phase||0,alert:e.alert||0,boss:Boolean(e.boss),final:Boolean(e.final),hp:Number(e.hp)|| (e.boss?game.spec.bossHp:1),maxHp:Number(e.maxHp)|| (e.boss?game.spec.bossHp:1),pattern:Number.isInteger(e.pattern)?e.pattern:game.spec.patternIndex,shotClock:e.shotClock||3}));
      game.bonusItems=(restore.bonusItems||game.bonusItems.map(i=>({...i,x:i.x/game.W,y:i.y/game.H}))).map(i=>({...i,x:i.x*game.W,y:i.y*game.H}));
      game.beacons=(restore.beacons||game.beacons.map(i=>({...i,x:i.x/game.W,y:i.y/game.H}))).map(i=>({...i,x:i.x*game.W,y:i.y*game.H}));
      game.powerups=(restore.powerups||game.powerups.map(i=>({...i,x:i.x/game.W,y:i.y/game.H}))).map(i=>({...i,x:i.x*game.W,y:i.y*game.H}));
      game.projectiles=(restore.projectiles||[]).map(i=>({...i,x:i.x*game.W,y:i.y*game.H,vx:i.vx*game.W,vy:i.vy*game.H}));
      game.kills=restore.kills||0;game.bonusCollected=restore.bonusCollected||0;game.bossDefeated=Boolean(restore.bossDefeated);
      game.levelElapsed=restore.levelElapsed||0;game.runTime=restore.runTime||0;
    } else {
      if(game.spec.mission==='boss'||game.spec.mission==='final'){
        game.enemies.push(spawnEnemy(0,true));
        for(let i=0;i<(game.spec.final?2:(game.level>=30?2:1));i++)game.enemies.push(spawnEnemy(i+1));
      }else for (let i = 0; i < (game.spec.mission==='bounty'?Math.max(1,Math.floor(game.level/15)+1):count); i++) game.enemies.push(spawnEnemy(i+1));
    }
    data.currentLevel=game.level;
    game.mode = 'playing'; game.lastSave = 0; game.shake = 0;
    startMusic();
    showGameplay(); updateHud(); saveCheckpoint();
    if(game.level>=3)awardAchievement('deep-signal','Deep signal');
    if(!restore&&game.spec.final){sound('boss');showToast('ULTIMATE CHALLENGE · THE BREACH CORE',3000);}
    else if(!restore&&game.spec.milestone){sound('milestone');showToast(`MILESTONE SECTOR ${game.level} · ${game.spec.theme.toUpperCase()}`,2500);}
  }
  function startRun(difficulty = 'medium', startLevel = 1) {
    const requested=Math.max(1,Math.min(MAX_LEVEL,Number(startLevel)||1));
    if(requested>data.unlocked){showToast('THAT SECTOR IS STILL LOCKED');return;}
    ensureAudio(); startMusic(); sound('ui');
    $('#exitSavedMessage').hidden = true;
    game.mode = 'playing'; game.level = requested; game.difficulty = DIFFICULTIES[difficulty] ? difficulty : (data.difficulty||'medium'); game.score = 0; game.health = requested>=41?2:3; game.totalCollected = 0; game.runTime=0;game.coinsThisRun=0;
    data.difficulty=game.difficulty;data.currentLevel=game.level;
    data.save = null; persist(); beginSector();
  }
  function resumeSavedRun() {
    const save = data.save;
    if (!save) return startRun(game.difficulty);
    ensureAudio(); startMusic();
    game.difficulty = DIFFICULTIES[save.difficulty] ? save.difficulty : (data.difficulty||'medium');
    game.level = Math.max(1, Math.min(data.unlocked, save.level || 1)); game.score = save.score || 0; game.health = Math.max(1, save.health || 3); game.totalCollected = save.totalCollected || 0;game.runTime=save.runTime||0;game.coinsThisRun=save.coinsThisRun||0;
    beginSector(save.pendingNext ? null : save);
  }
  // Store positions as ratios so a run can resume at a different window size.
  function saveCheckpoint() {
    if (!['playing','paused'].includes(game.mode)) return;
    data.save = {
      difficulty: game.difficulty, level: game.level, score: game.score, health: game.health,
      time: game.time, collected: game.collected, totalCollected: game.totalCollected, runTime:game.runTime,levelElapsed:game.levelElapsed,
      kills:game.kills,bonusCollected:game.bonusCollected,bossDefeated:game.bossDefeated,coinsThisRun:game.coinsThisRun,
      player: { x: game.W ? game.player.x/game.W : .13, y: game.H ? game.player.y/game.H : .5,shield:game.player.shield||0,speedBoost:game.player.speedBoost||0 },
      shards: game.shards.map(s => ({ x:s.x/game.W,y:s.y/game.H,phase:s.phase,spin:s.spin,alive:s.alive })),
      enemies: game.enemies.map(e => ({ ...e,x:e.x/game.W,y:e.y/game.H,stun:e.stun||0,phase:e.phase||0,alert:e.alert||0 })),
      bonusItems:game.bonusItems.map(i=>({...i,x:i.x/game.W,y:i.y/game.H})),
      beacons:game.beacons.map(i=>({...i,x:i.x/game.W,y:i.y/game.H})),
      powerups:game.powerups.map(i=>({...i,x:i.x/game.W,y:i.y/game.H})),
      projectiles:game.projectiles.map(i=>({...i,x:i.x/game.W,y:i.y/game.H,vx:i.vx/game.W,vy:i.vy/game.H})),
      pendingNext: false
    };
    data.currentLevel=game.level;data.difficulty=game.difficulty;data.highestUnlockedLevel=data.unlocked;
    persist();
  }
  function saveNextSector() {
    data.save = { difficulty:game.difficulty, level:Math.min(MAX_LEVEL, game.level+1), score:game.score, health:game.health, totalCollected:game.totalCollected, runTime:game.runTime, coinsThisRun:game.coinsThisRun,pendingNext:true };
    data.currentLevel=Math.min(MAX_LEVEL,game.level+1);data.highestUnlockedLevel=data.unlocked;
    persist();
  }
  function showGameplay() {
    $$('.screen').forEach(s => s.classList.remove('active'));
    $('#gameHud').classList.remove('hidden'); $('#gameHint').classList.remove('hidden');
    const touch = window.matchMedia('(pointer: coarse)').matches || game.W < 700;
    $('#touchControls').classList.toggle('hidden', !touch);
    $('#objectiveBanner').classList.remove('hidden');
    $('#app').classList.add('in-game');
    updateHud();
  }
  function showScreen(name) {
    $$('.screen').forEach(s => s.classList.remove('active'));
    const screen = $(`#screen-${name}`);
    if (screen) screen.classList.add('active');
    const inGame = ['playing','paused','levelcomplete'].includes(game.mode);
    $('#gameHud').classList.toggle('hidden', !inGame);
    $('#gameHint').classList.toggle('hidden', game.mode !== 'playing');
    $('#touchControls').classList.toggle('hidden', !(game.mode === 'playing' && (window.matchMedia('(pointer: coarse)').matches || game.W < 700)));
    $('#objectiveBanner').classList.toggle('hidden',!inGame);
    $('#bossHud').classList.toggle('hidden',!inGame||!activeBoss());
    $('#app').classList.toggle('in-game', inGame);
  }
  function pauseGame() {
    if (game.mode !== 'playing') return;
    game.mode = 'paused'; saveCheckpoint(); sound('ui'); showScreen('pause');
  }
  function resumeGame() {
    if (game.mode !== 'paused') return;
    game.mode = 'playing'; sound('ui'); showGameplay();
  }
  function openExitConfirmation() {
    if (!['menu','playing','paused'].includes(game.mode)) return;
    exitReturnMode = game.mode;
    exitConfirmOpen = true;
    showScreen('exit-confirm');
    $('#screen-exit-confirm [data-action="exit-confirm"]').focus({ preventScroll: true });
  }
  function cancelExitConfirmation() {
    if (!exitConfirmOpen) return;
    exitConfirmOpen = false;
    if (exitReturnMode === 'paused') {
      resumeGame();
      return;
    }
    game.mode = 'menu';
    showScreen('menu');
    updateMenuInfo();
    $('#screen-menu [data-action="exit-open"]').focus({ preventScroll: true });
  }
  function confirmExitToMenu() {
    if (!exitConfirmOpen) return;

    // Checkpoint first: this also persists level, score, health, collectibles, and arena state.
    if (game.mode === 'playing' || game.mode === 'paused') saveCheckpoint();
    data.currentLevel = Math.max(1, Math.min(data.unlocked, Number(data.save?.level || data.currentLevel) || 1));
    data.highestUnlockedLevel = data.unlocked;
    persist();

    exitConfirmOpen = false;
    keys.clear();
    game.input = { x: 0, y: 0 };
    game.pointer = { active: false, id: null, x: 0, y: 0 };
    game.toastTimer = 0;
    game.spawnClock = 0;
    game.lastFrame = 0;
    $('#stickKnob').style.transform = 'translate(0,0)';

    // The music interval is the only recurring audio timer. Suspending Web Audio also
    // stops any short sound effects that are still playing.
    stopMusic();
    if (audioContext && audioContext.state !== 'closed') audioContext.suspend().catch(() => {});
    stopRenderLoop();

    game.mode = 'menu';
    updateMenuInfo();
    $('#exitSavedMessage').hidden = false;
    showScreen('menu');
    // Paint one static menu frame after stopping the animation loop.
    render(performance.now());
    $('#screen-menu [data-action="start"]').focus({ preventScroll: true });
  }
  function spawnEnemy(index = 0, boss = false) {
    const side = Math.floor(Math.random()*4); const pad = enemyRadius()*2;
    let x,y;
    if(boss){
      const bodyRadius=enemyRadius()*2.15+5;
      const clearSpots=[[.68,.66],[.68,.32],[.62,.52],[.72,.82],[.55,.24],[.58,.78],[.82,.65]];
      const clear=clearSpots.find(([sx,sy])=>{
        const cx=px(sx),cy=py(sy);
        return Math.hypot(cx-game.player.x,cy-game.player.y)>Math.max(game.W*.25,bodyRadius*2)&&
          Math.hypot(cx-px(.87),cy-py(.5))>Math.max(game.W*.15,bodyRadius*2)&&
          !game.obstacles.some(obstacle=>circleRect(cx,cy,bodyRadius,obstacle));
      });
      const point=clear?{x:px(clear[0]),y:py(clear[1])}:randomOpenPoint(bodyRadius+5,[game.player]);
      x=point.x;y=point.y;
    }else{
      x=side===0?pad:side===1?game.W-pad:px(.22+Math.random()*.58);
      y=side===2?pad+80:side===3?game.H-pad:80+Math.random()*(game.H-160);
      if(Math.hypot(x-game.player.x,y-game.player.y)<game.W*.28){x=game.W*.82;y=game.H*(.25+Math.random()*.5);}
    }
    return { x, y, stun:0, phase:index*.7+Math.random()*4, alert:0, pattern:game.spec?.patternIndex||0, boss, final:boss&&game.spec?.final, hp:boss?game.spec.bossHp:1,maxHp:boss?game.spec.bossHp:1,shotClock:boss?(game.spec.final?1.35:3.2):0,attackPhase:1,attackFlash:0,index };
  }
  function activeBoss(){return game.enemies.find(e=>e.boss&&!e.dead)||null;}
  function objectiveComplete(){
    const spec=game.spec;if(!spec)return false;
    if(spec.mission==='shards'||spec.mission==='speedrun')return game.collected>=game.shards.length;
    if(spec.mission==='bounty')return game.kills>=spec.bounty;
    if(spec.mission==='beacons')return game.beacons.filter(b=>b.active).length>=spec.beaconCount;
    if(spec.mission==='survive')return game.levelElapsed>=spec.surviveTime;
    if(spec.mission==='boss'||spec.mission==='final')return game.bossDefeated;
    return false;
  }
  function objectiveProgress(){
    const spec=game.spec;if(!spec)return '';
    if(spec.mission==='shards')return `SHARDS ${game.collected}/${game.shards.length} · REACH THE EXIT`;
    if(spec.mission==='speedrun')return `SPRINT ${game.collected}/${game.shards.length} · TARGET ${spec.targetTime}s`;
    if(spec.mission==='bounty')return `HUNTERS ${game.kills}/${spec.bounty} · DASH TO DEFEAT`;
    if(spec.mission==='beacons')return `RELAYS ${game.beacons.filter(b=>b.active).length}/${spec.beaconCount} · TOUCH EACH SIGNAL`;
    if(spec.mission==='survive')return `SURVIVE ${Math.min(spec.surviveTime,Math.floor(game.levelElapsed))}/${spec.surviveTime}s · THEN REACH EXIT`;
    const boss=activeBoss();
    return boss?`${spec.final?'BREACH CORE':'GUARDIAN'} ${boss.hp}/${boss.maxHp} · DASH TO STRIKE`:`${spec.final?'CORE DESTROYED':'GUARDIAN DOWN'} · REACH EXIT`;
  }
  function exitRequirementText(){
    const spec=game.spec;if(!spec)return 'COMPLETE THE SECTOR OBJECTIVE';
    if(spec.mission==='shards'||spec.mission==='speedrun')return `RECOVER SHARDS ${game.collected}/${game.shards.length}`;
    if(spec.mission==='bounty')return `DASH HUNTERS ${game.kills}/${spec.bounty}`;
    if(spec.mission==='beacons')return `ACTIVATE RELAYS ${game.beacons.filter(b=>b.active).length}/${spec.beaconCount}`;
    if(spec.mission==='survive')return `SURVIVE ${Math.min(spec.surviveTime,Math.floor(game.levelElapsed))}/${spec.surviveTime}s`;
    const boss=activeBoss();
    return boss?`DASH ${spec.final?'BREACH CORE':'GUARDIAN'} ${boss.hp}/${boss.maxHp}`:'GUARDIAN DEFEATED';
  }
  function updateHud() {
    $('#hudLevel').innerHTML = `${String(game.level).padStart(2,'0')} <small>/ 50</small>`;
    $('#hudShards').innerHTML = `${game.collected} <small>/ ${game.shards.length}</small>`;
    $('#hudScore').textContent = String(game.score).padStart(6,'0');
    const health = $('#hudHealth'); health.innerHTML = '';
    for (let i=0;i<3;i++) { const heart=document.createElement('span'); heart.className=`health-heart${i>=game.health?' empty':''}`; heart.textContent='♥'; health.append(heart); }
    health.setAttribute('aria-label', `${game.health} lives remaining`);
    const seconds=Math.max(0,Math.ceil(game.time));
    $('#hudTimer').textContent=`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
    $('.timer-pill').classList.toggle('urgent',seconds<=15);
    $('#hudShardLabel').textContent=game.spec?.mission==='bounty'?'MARKS':game.spec?.mission==='beacons'?'RELICS':'SHARDS';
    $('#objectiveBadge').textContent=game.spec?.band?.toUpperCase()||'MISSION';
    $('#objectiveText').textContent=`${game.spec?.theme||''} · ${objectiveProgress()}`;
    const boss=activeBoss();$('#bossHud').classList.toggle('hidden',!boss);
    if(boss){$('#bossName').textContent=boss.final?`THE BREACH CORE · PHASE ${boss.attackPhase||1}`:'RIFT WARDEN';$('#bossHealthText').textContent=`${boss.hp} / ${boss.maxHp}`;$('#bossHealthBar').style.width=`${Math.max(0,boss.hp/boss.maxHp*100)}%`;}
  }
  function updateMenuInfo() {
    $('#menuBest').innerHTML = data.bestScore ? `BEST RUN&nbsp; ${String(data.bestScore).padStart(6,'0')}` : 'BEST RUN&nbsp; —';
    $('#menuProgress').textContent=`${data.completedLevels.length} / 50 CLEARED`;
    $('#continueButton').disabled = !data.save;
    $('#continueButton').setAttribute('aria-disabled', String(!data.save));
  }
  function showToast(message, duration=1500) {
    const el=$('#toast'); el.textContent=message; el.classList.add('show');
    if(game.toastTimeout)window.clearTimeout(game.toastTimeout);
    game.toastTimeout=window.setTimeout(()=>el.classList.remove('show'),duration);
  }
  function awardAchievement(id, label) {
    if (data.achievements.includes(id)) return;
    data.achievements.push(id);data.totalCoins+=10;data.rewards.push({label:`Badge: ${label}`,coins:10,level:game.level,date:Date.now()});
    if(data.rewards.length>100)data.rewards=data.rewards.slice(-100);persist();showToast(`BADGE EARNED · ${label.toUpperCase()} · +10 COINS`,2300);
  }
  function addParticles(x,y,count=12,color='#73f3ed',power=1) {
    if (!data.settings.effects) return;
    for(let i=0;i<count;i++) {
      const a=Math.random()*Math.PI*2,s=(35+Math.random()*125)*power;
      game.particles.push({x,y,vx:Math.cos(a)*s,vy:Math.sin(a)*s,life:.45+Math.random()*.55,max:.45+Math.random()*.55,size:1+Math.random()*2.5,color});
    }
  }
  function collectShard(shard) {
    shard.alive=false; game.collected++; game.totalCollected++; game.score+=150+game.level*10;
    sound('pickup'); addParticles(shard.x,shard.y,15,'#73f3ed',1.1); updateHud(); saveCheckpoint();
    if (game.totalCollected===1) awardAchievement('first-fragment','First fragment');
    if (game.collected===game.shards.length && objectiveComplete()) { showToast('OBJECTIVE COMPLETE · REACH THE RIFT',2200); sound('level'); }
  }
  function collectBonus(item){
    if(!item.alive)return;item.alive=false;game.bonusCollected++;game.coinsThisRun++;data.totalCoins++;game.score+=75+game.level;
    data.rewards.push({label:'Bonus cache',coins:1,level:game.level,date:Date.now()});if(data.rewards.length>100)data.rewards=data.rewards.slice(-100);
    sound('coin');addParticles(item.x,item.y,12,'#ffd778',1);persist();updateHud();saveCheckpoint();
    if(game.bonusCollected===game.spec.bonusCount)showToast('BONUS SIGNAL COMPLETE · STAR POTENTIAL UP',1600);
  }
  function collectPowerup(item){
    if(!item.alive)return;item.alive=false;const p=game.player;
    if(item.type==='shield')p.shield=Math.min(2,p.shield+1);
    if(item.type==='time')game.time=Math.min(game.spec.time+25,game.time+18);
    if(item.type==='mend')game.health=Math.min(3,game.health+1);
    if(item.type==='surge'){p.speedBoost=8;p.dashCooldown=0;}
    game.score+=100;awardReward(`Power-up: ${item.type}`,game.level);sound('milestone');addParticles(item.x,item.y,20,'#b89aff',1.2);showToast(`${item.type.toUpperCase()} POWER-UP`,1300);updateHud();saveCheckpoint();
  }
  function awardReward(label,level=game.level){
    data.rewards.push({label,level,date:Date.now()});if(data.rewards.length>100)data.rewards=data.rewards.slice(-100);persist();
  }
  function activateBeacon(beacon){
    if(beacon.active)return;beacon.active=true;game.score+=125;addParticles(beacon.x,beacon.y,20,'#7eeaa5',1.15);sound('level');updateHud();saveCheckpoint();
    const count=game.beacons.filter(b=>b.active).length;
    showToast(count===game.spec.beaconCount?'ALL RELAYS LIVE · REACH THE RIFT':`RELAY ${count} / ${game.spec.beaconCount} ACTIVATED`,1700);
  }
  // Dash follows current movement input, then recent velocity, then the last pointer direction.
  function dash() {
    if (game.mode!=='playing' || game.player.dashCooldown>0) return;
    let x=game.input.x,y=game.input.y;
    if (Math.hypot(x,y)<.15) { x=game.player.vx; y=game.player.vy; }
    if (Math.hypot(x,y)<.15&&game.pointer.active) { x=game.pointer.x-game.player.x; y=game.pointer.y-game.player.y; }
    if (Math.hypot(x,y)<.15) {
      const target=game.enemies.filter(enemy=>!enemy.dead).sort((a,b)=>Math.hypot(a.x-game.player.x,a.y-game.player.y)-Math.hypot(b.x-game.player.x,b.y-game.player.y))[0];
      if(target){x=target.x-game.player.x;y=target.y-game.player.y;}
    }
    if (Math.hypot(x,y)<.15) { x=1; y=0; }
    const length=Math.hypot(x,y)||1; game.player.dashX=x/length; game.player.dashY=y/length;
    game.player.dash=.22; game.player.dashCooldown=1.05; game.player.invulnerable=Math.max(game.player.invulnerable,.38);
    addParticles(game.player.x,game.player.y,10,'#bd9cff',1.35); sound('dash');
  }
  function pulse() {
    if (game.mode!=='playing') return;
    if (game.player.pulseCooldown>0) return;
    game.player.pulseCooldown=2.7; const radius=Math.max(100,game.W*.16);
    game.enemies.forEach(enemy=>{if(Math.hypot(enemy.x-game.player.x,enemy.y-game.player.y)<radius)enemy.stun=2.1;});
    addParticles(game.player.x,game.player.y,28,'#b898ff',1.6); sound('pulse');
    game.shake=data.settings.effects?4:0;
  }
  function damagePlayer(enemy) {
    if(game.player.invulnerable>0)return;
    if(game.player.shield>0){game.player.shield--;game.player.invulnerable=.55;enemy.stun=.8;addParticles(game.player.x,game.player.y,16,'#bc94ff',1.2);sound('pulse');showToast('PHASE SHIELD ABSORBED THE HIT');saveCheckpoint();return;}
    game.health--; game.player.invulnerable=1.35;
    const dx=game.player.x-enemy.x,dy=game.player.y-enemy.y,l=Math.hypot(dx,dy)||1;
    game.player.vx=dx/l*game.W*.35; game.player.vy=dy/l*game.W*.35;
    enemy.stun=.55; game.score=Math.max(0,game.score-35); game.shake=data.settings.effects?8:0;
    addParticles(game.player.x,game.player.y,17,'#ff72bb',1.15); sound('hit'); updateHud(); saveCheckpoint();
    if(game.health<=0) finishRun(false,'The hunters caught your signal.');
  }
  function starsForClear(){
    let stars=1;
    if(game.levelElapsed<=game.spec.targetTime)stars=2;
    if(game.levelElapsed<=game.spec.targetTime*.82&&game.health===3&&game.bonusCollected>=game.spec.bonusCount)stars=3;
    return stars;
  }
  function completeSector() {
    const spec=game.spec,level=game.level,oldStars=Number(data.starsByLevel[level]||0),earnedStars=starsForClear(),stars=Math.max(oldStars,earnedStars);
    const timeBonus=Math.floor(game.time)*3,levelPoints=Math.max(0,game.score-game.levelStartScore)+timeBonus;
    game.score+=timeBonus;data.totalScore+=levelPoints;
    if(!data.completedLevels.includes(level))data.completedLevels.push(level);
    data.completedLevels.sort((a,b)=>a-b);data.starsByLevel[level]=stars;
    data.unlocked=Math.max(data.unlocked,Math.min(MAX_LEVEL,level+1));data.highestUnlockedLevel=data.unlocked;data.currentLevel=Math.min(MAX_LEVEL,level+1);
    const groupBonus=level%5===0?25:0,milestoneBonus=spec.milestone?60:0,finalBonus=spec.final?250:0;
    const rewardCoins=spec.rewardCoins+game.bonusCollected*2+groupBonus+milestoneBonus+finalBonus;
    data.totalCoins+=rewardCoins;game.coinsThisRun+=rewardCoins;
    const rewards=[{label:`Sector ${level} clear`,coins:spec.rewardCoins,level,date:Date.now()}];
    if(groupBonus)rewards.push({label:`Five-sector streak ${Math.floor(level/5)}`,coins:groupBonus,level,date:Date.now()});
    if(spec.milestone)rewards.push({label:`Milestone guardian ${level}`,coins:milestoneBonus,level,date:Date.now()});
    if(spec.final)rewards.push({label:'Ultimate Champion',coins:finalBonus,level,date:Date.now()});
    data.rewards.push(...rewards);if(data.rewards.length>100)data.rewards=data.rewards.slice(-100);
    if(level%10===5&&level<50){const skin=SKINS[1+Math.floor((level-5)/10)];if(skin&&!data.unlockedSkins.includes(skin[0])){data.unlockedSkins.push(skin[0]);showToast(`${skin[1].toUpperCase()} PILOT SHELL UNLOCKED`,2400);}}
    if(level===50&&!data.unlockedSkins.includes('champion'))data.unlockedSkins.push('champion');
    if(!data.achievements.includes('first-clear'))awardAchievement('first-clear','First sector clear');
    if(earnedStars===3)awardAchievement('triple-star','Perfect signal');
    if(data.completedLevels.length>=25)awardAchievement('halfway','Halfway through the breach');
    persist();
    game.lastStars=earnedStars;game.bestStars=stars;game.lastCoins=rewardCoins;
    if(level>=MAX_LEVEL){finishRun(true,'',true);return;}
    sound(spec.milestone?'milestone':'level'); game.mode='levelcomplete'; saveNextSector();
    $('#completeLevel').textContent=String(level).padStart(2,'0');$('#completeScore').textContent=String(game.score).padStart(6,'0');
    $('#completeTitle').innerHTML=spec.milestone?`GUARDIAN <em>DEFEATED.</em>`:`SECTOR <em>CLEARED.</em>`;
    $('#completeMessage').textContent=`${spec.theme} stabilized · ${spec.pattern} hunters · ${spec.band} sector.`;
    $('#completeStarCount').textContent=`${earnedStars} / 3`;$('#completeCoins').textContent=String(rewardCoins).padStart(2,'0');
    $('#earnedStars').innerHTML=Array.from({length:3},(_,i)=>`<span class="${i<earnedStars?'':'unearned'}">★</span>`).join('');
    $('#nextLevelLabel').textContent=`ENTER SECTOR ${String(level+1).padStart(2,'0')}`;
    showScreen('levelcomplete');
  }
  function finishRun(victory, message='', levelAlreadyBanked=false) {
    game.mode=victory?'victory':'gameover';
    if(victory){game.score+=1500;data.totalScore+=1500;data.gameCompletions++;awardAchievement('rift-restored','Rift restored');awardAchievement('ultimate-champion','Ultimate Champion');sound('champion');}
    else sound('over');
    data.bestScore=Math.max(data.bestScore,game.score);
    if(!levelAlreadyBanked)data.totalScore+=Math.max(0,game.score-game.levelStartScore);
    if(game.score>0){data.highScores.push({score:game.score,level:game.level,difficulty:game.difficulty,date:Date.now()});data.highScores.sort((a,b)=>b.score-a.score);data.highScores=data.highScores.slice(0,5);}
    data.save=null; persist();
    if(victory){$('#victoryScore').textContent=String(game.score).padStart(6,'0');$('#victoryStats').innerHTML=`<div class="victory-stat"><span>SECTORS CLEARED</span><strong>${data.completedLevels.length} / 50</strong></div><div class="victory-stat"><span>STARS EARNED</span><strong>${Object.values(data.starsByLevel).reduce((a,b)=>a+b,0)} / 150</strong></div><div class="victory-stat"><span>COINS BANKED</span><strong>${data.totalCoins}</strong></div>`;showScreen('victory');}
    else {$('#gameoverMessage').textContent=message||'The signal went quiet. Catch your breath and try again.';$('#finalScore').textContent=String(game.score).padStart(6,'0');$('#finalLevel').textContent=`${String(game.level).padStart(2,'0')} / 50`;$('#finalPickups').textContent=String(game.totalCollected).padStart(2,'0');showScreen('gameover');}
  }

  // A capped frame delta keeps low frame rates from skipping collisions.
  function update(dt) {
    if(game.mode!=='playing')return;
    const p=game.player, diff=DIFFICULTIES[game.difficulty];
    const previousLevelElapsed=game.levelElapsed;
    game.elapsed+=dt;game.levelElapsed+=dt;game.runTime+=dt;game.time-=dt;game.spawnClock-=dt;
    if(game.spec.mission==='survive'&&previousLevelElapsed<game.spec.surviveTime&&game.levelElapsed>=game.spec.surviveTime){showToast('SURVIVAL COMPLETE · REACH THE RIFT',2400);sound('level');}
    p.invulnerable=Math.max(0,p.invulnerable-dt);p.dash=Math.max(0,p.dash-dt);p.dashCooldown=Math.max(0,p.dashCooldown-dt);p.pulseCooldown=Math.max(0,p.pulseCooldown-dt);
    if(game.time<=0){game.time=0;updateHud();finishRun(false,'The sector timer expired before the exit opened.');return;}
    let ix=game.input.x,iy=game.input.y;
    if(keys.has('ArrowLeft')||keys.has('a'))ix-=1;if(keys.has('ArrowRight')||keys.has('d'))ix+=1;
    if(keys.has('ArrowUp')||keys.has('w'))iy-=1;if(keys.has('ArrowDown')||keys.has('s'))iy+=1;
    const inputLen=Math.hypot(ix,iy);if(inputLen>1){ix/=inputLen;iy/=inputLen;}
    if(inputLen>.1){p.dashX=ix;p.dashY=iy;}
    p.speedBoost=Math.max(0,(p.speedBoost||0)-dt);
    const speed=game.W*.34*(p.speedBoost>0?1.32:1);
    if(p.dash>0){p.vx=p.dashX*speed*2.65;p.vy=p.dashY*speed*2.65;}
    else {const accel=Math.min(1,dt*11);p.vx+=(ix*speed-p.vx)*accel;p.vy+=(iy*speed-p.vy)*accel;if(inputLen<.08){p.vx*=Math.max(0,1-dt*8);p.vy*=Math.max(0,1-dt*8);}}
    const r=playerRadius();
    p.x=Math.max(r,Math.min(game.W-r,p.x+p.vx*dt));
    for(const o of game.obstacles)if(circleRect(p.x,p.y,r,o)){p.x-=p.vx*dt;p.vx=0;}
    p.y=Math.max(71+r,Math.min(game.H-r,p.y+p.vy*dt));
    for(const o of game.obstacles)if(circleRect(p.x,p.y,r,o)){p.y-=p.vy*dt;p.vy=0;}
    if(Math.hypot(p.vx,p.vy)>30){game.trail.push({x:p.x,y:p.y,life:.35,max:.35});if(game.trail.length>12)game.trail.shift();}
    game.trail.forEach(t=>t.life-=dt);game.trail=game.trail.filter(t=>t.life>0);
    game.shards.forEach(s=>{if(s.alive){s.phase+=dt*2.5;s.spin+=dt*1.4;if(Math.hypot(s.x-p.x,s.y-p.y)<r+crystalRadius()+3)collectShard(s);}});
    game.bonusItems.forEach(item=>{if(item.alive){item.phase+=dt*2.1;if(Math.hypot(item.x-p.x,item.y-p.y)<r+14)collectBonus(item);}});
    game.beacons.forEach(beacon=>{beacon.phase+=dt*1.3;if(!beacon.active&&Math.hypot(beacon.x-p.x,beacon.y-p.y)<r+beacon.r)activateBeacon(beacon);});
    game.powerups.forEach(item=>{item.phase+=dt*2;if(item.alive&&Math.hypot(item.x-p.x,item.y-p.y)<r+16)collectPowerup(item);});
    const liveEnemies=game.enemies.filter(e=>!e.dead).length;
    const maxEnemies=game.spec.final?6:game.spec.mission==='boss'?2+Math.floor(game.level/20):game.spec.mission==='bounty'?Math.min(6,2+Math.floor(game.level/12)):Math.min(9,2+Math.floor((game.level-1)/7));
    const wantsMore=game.spec.mission==='bounty'?game.kills<game.spec.bounty:(game.spec.mission==='boss'||game.spec.mission==='final')?!game.bossDefeated:true;
    const spawnEvery=Math.max(1.45,(10-game.level*.12)*diff.spawnScale);
    if(game.spawnClock<=0&&liveEnemies<maxEnemies&&wantsMore){game.enemies.push(spawnEnemy(game.enemies.length+game.kills));game.spawnClock=spawnEvery;}
    const enemySpeed=game.W*(.07+game.level*.0026)*diff.speedScale;
    for(const e of game.enemies){
      if(e.dead)continue;
      e.phase+=dt*(e.final?3:2);e.stun=Math.max(0,e.stun-dt);e.alert=Math.min(1,e.alert+dt*.8);
      const dx=p.x-e.x,dy=p.y-e.y,distance=Math.hypot(dx,dy)||1;
      if(e.boss&&e.stun<=0){
        e.shotClock-=dt;e.attackFlash=Math.max(0,(e.attackFlash||0)-dt);
        if(e.final){
          const phase=e.hp>e.maxHp*2/3?1:e.hp>e.maxHp/3?2:3;
          if(phase!==(e.attackPhase||1)){e.attackPhase=phase;e.attackFlash=.65;e.shotClock=Math.min(e.shotClock,.45);sound('boss');showToast(`BREACH CORE · PHASE ${phase}`,1500);addParticles(e.x,e.y,18,phase===3?'#ffd778':'#ff72bb',1.3);}
          if(e.shotClock<=0){
            const angle=Math.atan2(dy,dx),fan=e.attackPhase===1?[0]:e.attackPhase===2?[-.2,0,.2]:[-.42,-.21,0,.21,.42],speed=game.W*(e.attackPhase===3?.255:e.attackPhase===2?.225:.2);
            fan.forEach(offset=>game.projectiles.push({x:e.x,y:e.y,vx:Math.cos(angle+offset)*speed,vy:Math.sin(angle+offset)*speed,r:e.attackPhase===3?7:6,life:5,final:true,phase:e.attackPhase}));
            e.attackFlash=.3;e.shotClock=e.attackPhase===3?1.02:e.attackPhase===2?1.3:1.75;
          }
        }else if(e.shotClock<=0){const vx=dx/distance*game.W*.15,vy=dy/distance*game.W*.15;game.projectiles.push({x:e.x,y:e.y,vx,vy,r:6,life:5,final:false});e.shotClock=3.4;}
      }
      if(e.stun<=0){
        let tx=p.x,ty=p.y,turn=Math.sin(e.phase*2.1)*.36;
        if(e.pattern===1){tx+=-dy/distance*game.W*turn;ty+=dx/distance*game.W*turn;}
        if(e.pattern===2){const side=e.index%2?1:-1;tx+=-dy/distance*game.W*.14*side;ty+=dx/distance*game.W*.14*side;}
        if(e.pattern===3&&distance>game.W*.12){tx=p.x-dy/distance*game.W*.18;ty=p.y+dx/distance*game.W*.18;}
        if(e.pattern===4&&distance>game.W*.3){tx=e.x;ty=e.y;}
        const aimX=tx-e.x,aimY=ty-e.y,aimLength=Math.hypot(aimX,aimY)||1;
        let speed=enemySpeed*(e.boss?(e.final?1.38:1.2):1)*(e.pattern===4&&distance<game.W*.3?1.65:1);
        let vx=aimX/aimLength*speed,vy=aimY/aimLength*speed;
        if(e.pattern===1){vx+=-dy/distance*speed*turn;vy+=dx/distance*speed*turn;}
        e.x=Math.max(enemyRadius(),Math.min(game.W-enemyRadius(),e.x+vx*dt));for(const o of game.obstacles)if(circleRect(e.x,e.y,enemySize(e),o))e.x-=vx*dt;
        e.y=Math.max(78+enemyRadius(),Math.min(game.H-enemyRadius(),e.y+vy*dt));for(const o of game.obstacles)if(circleRect(e.x,e.y,enemySize(e),o))e.y-=vy*dt;
      }
      if(p.dash>0&&!e.dashHit&&Math.hypot(e.x-p.x,e.y-p.y)<enemySize(e)+r+7){e.hp--;e.dashHit=true;e.stun=e.boss?.75:1.1;game.score+=e.boss?65:45;addParticles(e.x,e.y,e.boss?16:9,e.final?'#ff9cce':'#bc94ff',e.boss?1.2:.8);sound(e.boss?'boss':'dash');if(e.hp<=0){e.dead=true;game.kills++;game.score+=e.boss?500:100;if(e.boss){game.bossDefeated=true;game.projectiles=[];sound(e.final?'champion':'milestone');showToast(e.final?'BREACH CORE DESTROYED':'GUARDIAN DEFEATED · REACH THE RIFT',2500);awardAchievement('guardian-slayer','Guardian slayer');}else showToast(game.kills>=game.spec.bounty?'BOUNTY CLEARED · REACH THE RIFT':`HUNTER DOWN · ${game.kills} / ${game.spec.bounty}`,game.kills>=game.spec.bounty?2200:900);}}
      if(p.dash<=0)e.dashHit=false;
      if(!e.dead&&Math.hypot(e.x-p.x,e.y-p.y)<enemySize(e)+r-2)damagePlayer(e);
      if(game.mode!=='playing')break;
    }
    if(game.mode!=='playing')return;
    game.enemies=game.enemies.filter(e=>!e.dead);
    game.projectiles.forEach(projectile=>{
      projectile.life-=dt;projectile.x+=projectile.vx*dt;projectile.y+=projectile.vy*dt;
      if(projectile.life<=0||projectile.x<0||projectile.x>game.W||projectile.y<70||projectile.y>game.H||game.obstacles.some(o=>circleRect(projectile.x,projectile.y,projectile.r,o)))projectile.dead=true;
      if(!projectile.dead&&Math.hypot(projectile.x-p.x,projectile.y-p.y)<projectile.r+r){damagePlayer(projectile);projectile.dead=true;addParticles(projectile.x,projectile.y,8,'#ff72bb',.8);}
    });game.projectiles=game.projectiles.filter(q=>!q.dead);
    if(game.mode!=='playing')return;
    game.particles.forEach(q=>{q.life-=dt;q.x+=q.vx*dt;q.y+=q.vy*dt;q.vx*=Math.max(0,1-dt*2);q.vy*=Math.max(0,1-dt*2);});game.particles=game.particles.filter(q=>q.life>0);
    game.shake=Math.max(0,game.shake-dt*22);
    if(objectiveComplete()&&Math.hypot(p.x-px(.87),p.y-py(.5))<Math.max(31,game.W*.038)){completeSector();return;}
    if(game.elapsed-game.lastSave>2){game.lastSave=game.elapsed;saveCheckpoint();}
    if(game.elapsed%0.18<dt)updateHud();
  }

  function roundedRect(c,x,y,w,h,r){c.beginPath();c.roundRect(x,y,w,h,r);}
  // Canvas rendering is split by scene layer to keep effects easy to tune.
  function drawBackground(now) {
    const hue=game.spec?.hue??263;
    const g=ctx.createRadialGradient(game.W*.68,game.H*.38,10,game.W*.54,game.H*.5,Math.max(game.W,game.H)*.83);
    g.addColorStop(0,`hsl(${hue} 38% 15%)`);g.addColorStop(.48,'#0d1220');g.addColorStop(1,'#080b13');ctx.fillStyle=g;ctx.fillRect(0,0,game.W,game.H);
    game.stars.forEach(s=>{const twinkle=data.settings.reducedMotion ? .94 : (Math.sin(now*.0007+s.phase)+1)*.13+.72;ctx.globalAlpha=s.a*twinkle;ctx.fillStyle='#c5daf2';ctx.beginPath();ctx.arc(s.x,s.y,s.r,0,Math.PI*2);ctx.fill();});ctx.globalAlpha=1;
    ctx.save();ctx.strokeStyle='rgba(137,160,196,.035)';ctx.lineWidth=1;const step=Math.max(36,game.W*.052);for(let x=(now*.006)%step;x<game.W;x+=step){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,game.H);ctx.stroke();}for(let y=0;y<game.H;y+=step){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(game.W,y);ctx.stroke();}ctx.restore();
    const haze=ctx.createRadialGradient(game.W*.5,game.H*.51,2,game.W*.5,game.H*.51,game.W*.47);haze.addColorStop(0,`hsla(${(hue+32)%360} 85% 68% / .10)`);haze.addColorStop(1,'transparent');ctx.fillStyle=haze;ctx.fillRect(0,0,game.W,game.H);
  }
  function drawObstacles(now) {
    game.obstacles.forEach(o=>{
      ctx.save();ctx.shadowBlur=10;ctx.shadowColor='rgba(82,189,211,.08)';
      const grad=ctx.createLinearGradient(o.x,o.y,o.x+o.w,o.y+o.h);grad.addColorStop(0,'rgba(32,41,59,.88)');grad.addColorStop(1,'rgba(17,23,39,.94)');
      roundedRect(ctx,o.x,o.y,o.w,o.h,Math.min(8,o.h/2));ctx.fillStyle=grad;ctx.fill();ctx.strokeStyle=`hsla(${game.spec?.hue??190} 80% 76% / .28)`;ctx.lineWidth=1;ctx.stroke();ctx.shadowBlur=0;
      ctx.fillStyle=`hsla(${game.spec?.hue??190} 90% 72% / ${.18+Math.sin(now*.001+o.phase)*.07})`;ctx.fillRect(o.x+7,o.y+o.h*.34,Math.min(23,o.w*.17),Math.max(1,o.h*.13));
      ctx.fillStyle='rgba(183,154,255,.24)';ctx.fillRect(o.x+o.w-15,o.y+o.h*.34,7,Math.max(1,o.h*.13));ctx.restore();
    });
  }
  function drawPortal(now) {
    const x=px(.87),y=py(.5),ready=objectiveComplete(),rad=Math.max(25,Math.min(43,game.W*.042)),pulse=1+Math.sin(now*.0024)*.055,hue=game.spec?.hue??190;
    ctx.save();ctx.translate(x,y);ctx.scale(1,pulse);ctx.rotate(now*.00013);
    ctx.beginPath();ctx.arc(0,0,rad*1.52,0,Math.PI*2);ctx.strokeStyle=ready?'rgba(115,243,237,.17)':'rgba(152,140,210,.10)';ctx.setLineDash([2,8]);ctx.lineWidth=1;ctx.stroke();ctx.setLineDash([]);
    for(let i=0;i<3;i++){ctx.beginPath();ctx.ellipse(0,0,rad*(.72+i*.16),rad*(.55+i*.13),i*.65,now*.0005+i*1.5,now*.0005+i*1.5+Math.PI*1.52);ctx.strokeStyle=ready?`hsla(${hue} 95% 78% / ${.7-i*.14})`:`rgba(169,152,240,${.38-i*.07})`;ctx.lineWidth=i===0?2:1;ctx.shadowBlur=ready?13:6;ctx.shadowColor=ready?`hsl(${hue} 95% 72%)`:'#8b7ce1';ctx.stroke();}
    ctx.rotate(-now*.00013);const core=ctx.createRadialGradient(0,0,1,0,0,rad*.86);core.addColorStop(0,ready?'rgba(181,255,249,.64)':'rgba(167,150,245,.3)');core.addColorStop(.25,ready?'rgba(64,227,227,.25)':'rgba(82,71,145,.18)');core.addColorStop(1,'rgba(6,10,19,0)');ctx.beginPath();ctx.arc(0,0,rad*.86,0,Math.PI*2);ctx.fillStyle=core;ctx.fill();
    ctx.restore();ctx.fillStyle=ready?`hsl(${hue} 90% 80%)`:'rgba(198,204,224,.78)';ctx.textAlign='center';ctx.font='8px "DM Mono", monospace';ctx.fillText(ready?'EXIT OPEN':'EXIT SEALED',x,y+rad+18);
    if(!ready){ctx.fillStyle='rgba(187,197,218,.72)';ctx.font='6px "DM Mono", monospace';ctx.fillText(exitRequirementText(),x,y+rad+29,game.W*.28);}
    if(ready){ctx.save();ctx.strokeStyle=`hsla(${hue} 85% 72% / .32)`;ctx.setLineDash([4,10]);ctx.beginPath();ctx.moveTo(game.player.x,game.player.y);ctx.lineTo(x,y);ctx.stroke();ctx.restore();}
  }
  function drawShard(s,now) {
    if(!s.alive)return;const r=crystalRadius(),y=s.y+Math.sin(s.phase)*4;
    ctx.save();ctx.translate(s.x,y);ctx.rotate(s.spin);
    const hue=game.spec?.hue??190;ctx.beginPath();ctx.arc(0,0,r*2.25,0,Math.PI*2);ctx.fillStyle=`hsla(${hue} 90% 72% / .12)`;ctx.shadowBlur=16;ctx.shadowColor=`hsl(${hue} 90% 70%)`;ctx.fill();ctx.shadowBlur=0;
    ctx.rotate(Math.PI/4);ctx.fillStyle=`hsl(${hue} 82% 62%)`;ctx.fillRect(-r*.72,-r*.72,r*1.44,r*1.44);ctx.fillStyle=`hsl(${hue} 100% 88%)`;ctx.fillRect(-r*.34,-r*.34,r*.68,r*.68);
    ctx.restore();
  }
  function drawBonus(item,now){
    if(!item.alive)return;const r=9+Math.sin(item.phase)*1.4;ctx.save();ctx.translate(item.x,item.y);ctx.rotate(item.phase*.4);
    ctx.beginPath();ctx.arc(0,0,r*1.8,0,Math.PI*2);ctx.fillStyle='rgba(255,215,120,.11)';ctx.shadowBlur=14;ctx.shadowColor='#ffd778';ctx.fill();ctx.shadowBlur=0;
    ctx.beginPath();ctx.moveTo(0,-r);ctx.lineTo(r*.78,0);ctx.lineTo(0,r);ctx.lineTo(-r*.78,0);ctx.closePath();ctx.fillStyle='#ffd778';ctx.fill();ctx.strokeStyle='#fff0b5';ctx.stroke();ctx.restore();
  }
  function drawBeacon(beacon,now){
    ctx.save();ctx.translate(beacon.x,beacon.y);ctx.rotate(now*.0003+beacon.phase);
    ctx.beginPath();ctx.arc(0,0,beacon.r*(beacon.active?1.5:1.15),0,Math.PI*2);ctx.strokeStyle=beacon.active?'rgba(126,234,165,.52)':'rgba(126,234,165,.18)';ctx.setLineDash([3,5]);ctx.stroke();ctx.setLineDash([]);
    ctx.beginPath();ctx.moveTo(0,-beacon.r);ctx.lineTo(beacon.r*.8,0);ctx.lineTo(0,beacon.r);ctx.lineTo(-beacon.r*.8,0);ctx.closePath();ctx.fillStyle=beacon.active?'#7eeaa5':'rgba(64,150,111,.6)';ctx.fill();ctx.strokeStyle='#c5ffe0';ctx.stroke();ctx.restore();
  }
  function drawPowerup(item,now){
    if(!item.alive)return;ctx.save();ctx.translate(item.x,item.y);ctx.rotate(now*.001+item.phase);ctx.beginPath();ctx.rect(-11,-11,22,22);ctx.fillStyle='rgba(188,148,255,.18)';ctx.shadowBlur=17;ctx.shadowColor='#bc94ff';ctx.fill();ctx.strokeStyle='#d3b7ff';ctx.stroke();ctx.rotate(-now*.001-item.phase);ctx.fillStyle='#f5e9ff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 12px "DM Mono", monospace';ctx.fillText(item.type==='shield'?'S':item.type==='time'?'T':item.type==='mend'?'＋':'↯',0,1);ctx.restore();
  }
  function drawEnemy(e,now) {
    const r=enemySize(e),bossPhase=Math.max(1,Math.min(3,e.attackPhase||1)),bossHue=e.final?([342,18,44][bossPhase-1]):game.spec?.hue??300;ctx.save();ctx.translate(e.x,e.y);if(e.final&&e.attackFlash>0){const pulse=1+e.attackFlash*.1;ctx.scale(pulse,pulse);}ctx.rotate(e.phase*.25);
    ctx.globalAlpha=e.stun>0?.45:1;
    const hue=e.final?bossHue:e.boss?game.spec?.hue??300:330;
    ctx.beginPath();ctx.arc(0,0,r*1.62,0,Math.PI*2);ctx.fillStyle=e.stun>0?'rgba(188,148,255,.14)':`hsla(${hue} 90% 68% / .13)`;ctx.shadowBlur=e.boss?25:16;ctx.shadowColor=e.stun>0?'#bc94ff':`hsl(${hue} 90% 68%)`;ctx.fill();ctx.shadowBlur=0;
    if(e.boss){ctx.beginPath();ctx.arc(0,0,r*1.35,now*.001,now*.001+Math.PI*1.78);ctx.strokeStyle=e.final?`hsla(${hue} 100% 82% / .9)`:'rgba(205,177,255,.72)';ctx.lineWidth=2;ctx.stroke();}
    if(e.final){for(let i=0;i<bossPhase;i++){ctx.beginPath();ctx.ellipse(0,0,r*(1.93+i*.25),r*(1.42+i*.19),i*.7,now*-.0005+i,now*-.0005+i+Math.PI*1.56);ctx.strokeStyle=`hsla(${hue} 100% 74% / ${.5-i*.09})`;ctx.lineWidth=i===bossPhase-1?2:1;ctx.stroke();}}
    ctx.beginPath();ctx.moveTo(0,-r*1.1);ctx.lineTo(r*.9,-r*.2);ctx.lineTo(r*.63,r*.8);ctx.lineTo(-r*.63,r*.8);ctx.lineTo(-r*.9,-r*.2);ctx.closePath();ctx.fillStyle=e.stun>0?'#8a73c7':e.final?`hsl(${hue} 58% 42%)`:e.boss?'#6858a8':'#d45494';ctx.fill();ctx.strokeStyle=e.stun>0?'#d7c7ff':e.final?`hsl(${hue} 100% 80%)`:e.boss?'#d4b8ff':'#ffa2d1';ctx.lineWidth=e.boss?2:1;ctx.stroke();
    ctx.beginPath();ctx.arc(0,0,r*.28,0,Math.PI*2);ctx.fillStyle=e.stun>0?'#d6c7ff':'#fff0f8';ctx.fill();
    if(e.boss){ctx.beginPath();ctx.arc(0,0,r*1.83,-Math.PI/2,-Math.PI/2+Math.PI*2*Math.max(0,e.hp/e.maxHp));ctx.strokeStyle=e.final?'#ff72bb':'#c4a2ff';ctx.lineWidth=2;ctx.stroke();}
    ctx.globalAlpha=1;ctx.restore();
  }
  function drawPlayer(now) {
    const p=game.player,r=playerRadius();
    game.trail.forEach(t=>{ctx.globalAlpha=Math.max(0,t.life/t.max)*.19;ctx.beginPath();ctx.arc(t.x,t.y,r*.65,0,Math.PI*2);ctx.fillStyle='#75f4ed';ctx.fill();});ctx.globalAlpha=1;
    if(p.invulnerable>0&&Math.floor(now/70)%2===0)return;
    ctx.save();ctx.translate(p.x,p.y);ctx.rotate(Math.atan2(p.dashY,p.dashX));
    if(p.dash>0){ctx.beginPath();ctx.ellipse(-r*1.4,0,r*2.4,r*.65,0,0,Math.PI*2);ctx.fillStyle='rgba(115,243,237,.3)';ctx.shadowBlur=19;ctx.shadowColor='#73f3ed';ctx.fill();}
    const skins={default:['#f3fffe','#8afff2','#35aebc'],ion:['#edffff','#89d6ff','#4575cf'],plasma:['#fff1ff','#ed9aff','#9746ce'],solar:['#fff9da','#ffd778','#df7b44'],aurora:['#f2ffea','#9df4ae','#36a980'],void:['#fff2fc','#f28bc1','#9d356f'],champion:['#fff9d9','#ffd778','#bd75ff']};
    const skin=skins[data.selectedSkin]||skins.default;
    if(p.shield>0){ctx.beginPath();ctx.arc(0,0,r*2.05+Math.sin(now*.007)*2,0,Math.PI*2);ctx.strokeStyle='rgba(188,148,255,.8)';ctx.lineWidth=2;ctx.shadowBlur=14;ctx.shadowColor='#bc94ff';ctx.stroke();ctx.shadowBlur=0;}
    ctx.beginPath();ctx.arc(0,0,r*1.68,0,Math.PI*2);ctx.fillStyle=`hsla(${game.spec?.hue??190} 90% 72% / .1)`;ctx.shadowBlur=19;ctx.shadowColor=`hsl(${game.spec?.hue??190} 90% 72%)`;ctx.fill();ctx.shadowBlur=0;
    ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);const body=ctx.createRadialGradient(-r*.3,-r*.35,1,0,0,r);body.addColorStop(0,skin[0]);body.addColorStop(.3,skin[1]);body.addColorStop(1,skin[2]);ctx.fillStyle=body;ctx.fill();ctx.strokeStyle='rgba(255,255,255,.82)';ctx.lineWidth=1;ctx.stroke();
    ctx.beginPath();ctx.moveTo(r*.1,-r*.46);ctx.lineTo(r*.58,0);ctx.lineTo(r*.1,r*.46);ctx.fillStyle='#efffff';ctx.fill();ctx.restore();
  }
  function drawParticles() {
    game.particles.forEach(q=>{ctx.globalAlpha=Math.max(0,q.life/q.max);ctx.fillStyle=q.color;ctx.beginPath();ctx.arc(q.x,q.y,q.size*Math.min(1,q.life*2),0,Math.PI*2);ctx.fill();});ctx.globalAlpha=1;
  }
  function drawProjectiles(){
    game.projectiles.forEach(q=>{const color=q.final?(q.phase===3?'#ffd778':q.phase===2?'#ff9abf':'#ff72bb'):'#c59cff';ctx.beginPath();ctx.arc(q.x,q.y,q.r,0,Math.PI*2);ctx.fillStyle=color;ctx.shadowBlur=16;ctx.shadowColor=color;ctx.fill();ctx.shadowBlur=0;});
  }
  function render(now) {
    ctx.setTransform(game.dpr,0,0,game.dpr,0,0);drawBackground(now);
    if(['playing','paused','levelcomplete'].includes(game.mode)){
      ctx.save();if(game.shake>0){ctx.translate((Math.random()-.5)*game.shake,(Math.random()-.5)*game.shake);}
      drawObstacles(now);drawPortal(now);game.shards.forEach(s=>drawShard(s,now));game.bonusItems.forEach(i=>drawBonus(i,now));game.beacons.forEach(b=>drawBeacon(b,now));game.powerups.forEach(i=>drawPowerup(i,now));drawProjectiles();game.enemies.forEach(e=>drawEnemy(e,now));drawParticles();drawPlayer(now);ctx.restore();
    }else{
      const x=game.W*.69,y=game.H*.52,r=Math.min(game.W,game.H)*.12;
      ctx.save();ctx.translate(x,y);ctx.rotate(now*.0001);for(let i=0;i<4;i++){ctx.beginPath();ctx.ellipse(0,0,r*(1+i*.15),r*(.53+i*.12),i*.62,0,Math.PI*1.83);ctx.strokeStyle=`rgba(${i%2?'115,243,237':'170,145,255'},${.11-i*.014})`;ctx.lineWidth=1;ctx.stroke();}ctx.restore();
      const glow=ctx.createRadialGradient(x,y,0,x,y,r*1.5);glow.addColorStop(0,'rgba(102,98,218,.16)');glow.addColorStop(1,'transparent');ctx.fillStyle=glow;ctx.beginPath();ctx.arc(x,y,r*1.5,0,Math.PI*2);ctx.fill();
    }
    if(game.mode==='playing')update(Math.min(.034,(now-game.lastFrame)/1000||.016));
    game.lastFrame=now;
    if (animationRunning) animationFrameId=requestAnimationFrame(render);
    else animationFrameId=null;
  }

  function renderHighScores() {
    const list=$('#highScoreList'),empty=$('#emptyScores');list.innerHTML='';
    if(!data.highScores.length){empty.style.display='block';list.style.display='none';return;}
    empty.style.display='none';list.style.display='block';
    data.highScores.slice(0,5).forEach((item,index)=>{const li=document.createElement('li');[String(index+1).padStart(2,'0'),`RUNNER ${String(index+1).padStart(2,'0')}`,`${String(Number(item.level)||1).padStart(2,'0')} / 50`,String(Number(item.score)||0).padStart(6,'0')].forEach(value=>{const span=document.createElement('span');span.textContent=value;li.append(span);});list.append(li);});
  }
  function renderAchievements() {
    const records=[
      ['first-fragment','First Fragment','Collect your first shard.','✧'],
      ['first-clear','First Clear','Complete a campaign sector.','◈'],
      ['triple-star','Perfect Signal','Earn a three-star sector rating.','★'],
      ['deep-signal','Deep Signal','Reach sector three.','⌁'],
      ['guardian-slayer','Guardian Slayer','Defeat a milestone guardian.','♢'],
      ['halfway','Halfway There','Complete 25 different sectors.','◉'],
      ['rift-restored','Rift Restored','Clear all 50 sectors.','✦'],
      ['ultimate-champion','Ultimate Champion','Defeat the Level 50 breach core.','♛']
    ];
    const list=$('#achievementList');list.innerHTML='';
    records.forEach(([id,title,description,icon])=>{const earned=data.achievements.includes(id);const row=document.createElement('div');row.className=`achievement-item${earned?'':' locked'}`;const emblem=document.createElement('span');emblem.className='achievement-icon';emblem.textContent=earned?icon:'?';const copy=document.createElement('div');const strong=document.createElement('strong');strong.textContent=title;const small=document.createElement('small');small.textContent=description;copy.append(strong,small);const status=document.createElement('span');status.className='achievement-status';status.textContent=earned?'LOGGED':'LOCKED';row.append(emblem,copy,status);list.append(row);});
  }
  function levelTitle(level,spec=makeLevelSpec(level)){
    if(level===50)return 'THE BREACH CORE';
    if(spec.mission==='boss')return `WARDEN ${String(level).padStart(2,'0')}`;
    return `${spec.theme.toUpperCase()} · ${spec.missionName.toUpperCase()}`;
  }
  function levelDescription(spec){
    if(spec.final)return `Ultimate boss · ${spec.bossHp} core strikes across three attack phases · ${spec.pattern} pattern · champion trophy.`;
    if(spec.mission==='boss')return `Milestone guardian · ${spec.bossHp} strikes to break · ${spec.theme} arena · +${spec.rewardCoins+60} base coins.`;
    if(spec.mission==='shards')return `Recover ${spec.shards} shards and reach the exit. ${spec.pattern} hunters patrol this ${spec.theme} field.`;
    if(spec.mission==='speedrun')return `Limited sprint · recover ${spec.shards} shards within ${spec.targetTime}s · ${spec.pattern} hunters.`;
    if(spec.mission==='bounty')return `Defeat ${spec.bounty} hunters with phase dashes, then escape. Enemy pattern: ${spec.pattern}.`;
    if(spec.mission==='beacons')return `Touch ${spec.beaconCount} relays to open the exit. Recover optional shards for score.`;
    return `Survive for ${spec.surviveTime}s, then reach the exit. ${spec.pattern} hunters close in as the window narrows.`;
  }
  function renderLevelGrid(){
    const grid=$('#levelGrid');grid.innerHTML='';
    const query=(game.levelQuery||'').trim().toLowerCase();
    for(let level=1;level<=MAX_LEVEL;level++){
      const spec=makeLevelSpec(level),completed=data.completedLevels.includes(level),locked=level>data.unlocked,stars=Number(data.starsByLevel[level]||0);
      const rangeStart=game.levelRange==='all'?1:Number(game.levelRange||1),inRange=game.levelRange==='all'||(level>=rangeStart&&level<rangeStart+10);
      const searchText=`${level} ${String(level).padStart(2,'0')} ${spec.band} ${spec.theme} ${spec.missionName} ${spec.pattern}`.toLowerCase();
    const button=document.createElement('button');button.type='button';button.className=`level-tile${completed?' completed':''}${level===data.unlocked?' current':''}${level===game.selectedLevel?' chosen':''}${locked?' locked':''}${spec.milestone?' milestone':''}${spec.final?' final-level':''}`;
      button.dataset.level=String(level);button.disabled=locked;button.hidden=!inRange||(query&&!searchText.includes(query));
      button.title=locked?`Sector ${level} locked — clear sector ${level-1} first.`:`Sector ${level}: ${spec.band}, ${spec.missionName}${completed?`, ${stars} stars earned`:''}`;
      const number=document.createElement('span');number.className='tile-number';number.textContent=String(level).padStart(2,'0');
      const starLine=document.createElement('span');starLine.className='tile-stars';starLine.innerHTML=Array.from({length:3},(_,i)=>`<span class="${i<stars?'':'unearned'}">${completed?'★':'☆'}</span>`).join('');
      const status=document.createElement('span');status.className='tile-status';status.textContent=locked?'🔒':completed?'✓':level===data.unlocked?'NOW':'OPEN';
      button.append(number,starLine,status);grid.append(button);
    }
  }
  function updateSelectedLevel(){
    const level=game.selectedLevel,spec=makeLevelSpec(level),completed=data.completedLevels.includes(level),stars=Number(data.starsByLevel[level]||0);
    $('#selectedLevelEmblem').textContent=String(level).padStart(2,'0');
    $('#selectedLevelBand').textContent=`${spec.band.toUpperCase()} · SECTOR ${String(level).padStart(2,'0')}${completed?` · ${stars} ★`:''}`;
    $('#selectedLevelTitle').textContent=levelTitle(level,spec);
    $('#selectedLevelDescription').textContent=levelDescription(spec);
    $('#campaignCurrentLevel').textContent=`${String(level).padStart(2,'0')} / 50`;
    $('#campaignCurrentDifficulty').textContent=spec.band.toUpperCase();
    $('#campaignHighestLevel').textContent=`${String(data.unlocked).padStart(2,'0')} / 50`;
    $('#campaignTotalScore').textContent=String(data.totalScore).padStart(6,'0');
    $('#launchLevel').disabled=level>data.unlocked;
    $('#launchLevel span').textContent=level===50?'FACE FINAL BOSS':`PLAY SECTOR ${String(level).padStart(2,'0')}`;
  }
  function renderSkins(){
    const select=$('#skinSelect');select.innerHTML='';
    SKINS.filter(([id])=>data.unlockedSkins.includes(id)).forEach(([id,label])=>{const option=document.createElement('option');option.value=id;option.textContent=label.toUpperCase();select.append(option);});
    if(!data.unlockedSkins.includes(data.selectedSkin))data.selectedSkin='default';select.value=data.selectedSkin;
  }
  function renderLevelSelect(){
    if(game.selectedLevel>data.unlocked||game.selectedLevel<1)game.selectedLevel=Math.max(1,Math.min(data.unlocked,data.currentLevel||1));
    game.difficulty=data.difficulty||'medium';$('#campaignDifficulty').textContent=(DIFFICULTIES[game.difficulty]||DIFFICULTIES.medium).name.toUpperCase();
    $('#completedCount').textContent=String(data.completedLevels.length);const pct=Math.round(data.completedLevels.length/MAX_LEVEL*100);
    $('#campaignPercent').textContent=`${pct}%`;$('#campaignProgressBar').style.width=`${pct}%`;
    $('#walletCoins').textContent=String(data.totalCoins);$('#bankedScore').textContent=String(data.totalScore);renderSkins();renderLevelGrid();updateSelectedLevel();
  }
  function selectLevel(level){
    if(level>data.unlocked||level<1)return;
    game.selectedLevel=level;data.currentLevel=level;persist();renderLevelGrid();updateSelectedLevel();
  }
  function applySettings() {
    for(const name of ['sound','music','effects','reducedMotion']){
      const el=$(`#${name==='reducedMotion'?'motion':name}Toggle`);el.setAttribute('aria-pressed',String(Boolean(data.settings[name])));
    }
    document.documentElement.classList.toggle('reduced-motion',Boolean(data.settings.reducedMotion));
    if(data.settings.music){if(audioContext)startMusic();}else stopMusic();
  }
  function toggleFullscreen() {
    if(!document.fullscreenElement){const request=document.documentElement.requestFullscreen?.();request?.catch(()=>{});}else{const request=document.exitFullscreen?.();request?.catch(()=>{});}
  }
  function handleAction(button) {
    const action=button.dataset.action;
    if(action==='exit-open'){openExitConfirmation();return;}
    if(action==='exit-cancel'){cancelExitConfirmation();return;}
    if(action==='exit-confirm'){confirmExitToMenu();return;}
    if(action==='start'){
      game.difficulty=data.difficulty||'medium';game.selectedLevel=Math.min(data.unlocked,data.currentLevel||data.unlocked);game.mode='levels';renderLevelSelect();showScreen('levels');sound('ui');return;
    }
    if(action==='choose-difficulty'){
      data.difficulty=DIFFICULTIES[button.dataset.difficulty]?button.dataset.difficulty:'medium';game.difficulty=data.difficulty;persist();
      $$('.difficulty-card').forEach(c=>c.classList.toggle('selected',c.dataset.difficulty===data.difficulty));
      game.mode='levels';game.selectedLevel=Math.min(data.unlocked,data.currentLevel||data.unlocked);renderLevelSelect();showScreen('levels');sound('ui');return;
    }
    if(action==='launch-level'){startRun(data.difficulty||game.difficulty,game.selectedLevel);return;}
    if(action==='continue'){if(data.save)resumeSavedRun();return;}
    if(action==='pause'){pauseGame();return;}
    if(action==='resume'){resumeGame();return;}
    if(action==='restart'){if(game.mode==='paused'){game.score=Math.max(0,game.score-50);beginSector();}return;}
    if(action==='next-level'){game.level=Math.min(MAX_LEVEL,game.level+1);beginSector();return;}
    if(action==='retry'){startRun(game.difficulty,game.level);return;}
    if(action==='level-select'){
      game.mode='levels';game.selectedLevel=Math.max(1,Math.min(data.unlocked,data.currentLevel||data.unlocked));renderLevelSelect();showScreen('levels');sound('ui');return;
    }
    if(action==='instructions'||action==='difficulty'||action==='settings'||action==='about'||action==='highscores'||action==='achievements'){
      if(game.mode==='playing')saveCheckpoint();
      game.mode=action;if(action==='highscores')renderHighScores();if(action==='difficulty')$$('.difficulty-card').forEach(c=>c.classList.toggle('selected',c.dataset.difficulty===data.difficulty));if(action==='achievements')renderAchievements();showScreen(action);sound('ui');return;
    }
    if(action==='menu'||action==='home'){
      if(game.mode==='playing'||game.mode==='paused')saveCheckpoint();
      game.mode='menu';updateMenuInfo();showScreen('menu');sound('ui');return;
    }
    if(action==='fullscreen'){toggleFullscreen();sound('ui');return;}
  }
  // One delegated action handler keeps menu, HUD, settings, and result buttons in sync.
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-action]');
    if(button){if(button.disabled)return;handleAction(button);return;}
    const toggle=event.target.closest('.toggle');
    if(toggle){
      const name=toggle.dataset.setting;data.settings[name]=!data.settings[name];
      if((name==='music'&&data.settings.music)||(name==='sound'&&data.settings.sound))ensureAudio();
      persist();applySettings();if(data.settings.music&&audioContext)startMusic();sound('ui');return;
    }
    const levelButton=event.target.closest('[data-level]');
    if(levelButton){selectLevel(Number(levelButton.dataset.level));return;}
    const rangeButton=event.target.closest('[data-range]');
    if(rangeButton){game.levelRange=rangeButton.dataset.range;$$('.range-button').forEach(b=>b.classList.toggle('active',b===rangeButton));renderLevelGrid();return;}
  });
  $$('.difficulty-card').forEach(card=>card.addEventListener('click',()=>{$$('.difficulty-card').forEach(c=>c.classList.toggle('selected',c===card));}));
  document.addEventListener('keydown',event=>{
    const key=event.key.length===1?event.key.toLowerCase():event.key;
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(key)&&game.mode==='playing')event.preventDefault();
    keys.add(key);
    if(key==='Escape'){if(exitConfirmOpen){event.preventDefault();cancelExitConfirmation();return;}if(game.mode==='playing')pauseGame();else if(game.mode==='paused')resumeGame();else if(game.mode==='levels'||game.mode==='difficulty') {game.mode='menu';showScreen('menu');}}
    if(key===' '||key==='Spacebar'){if(game.mode==='playing')dash();}
    if(key==='Enter'&&game.mode==='menu'&&!event.target.closest('button')){event.preventDefault();handleAction({dataset:{action:'start'}});}
    if(key==='Enter'&&game.mode==='levels'&&event.target.matches('.level-tile')){event.preventDefault();selectLevel(Number(event.target.dataset.level));}
  });
  document.addEventListener('keyup',event=>keys.delete(event.key.length===1?event.key.toLowerCase():event.key));
  window.addEventListener('blur',()=>{keys.clear();if(game.mode==='playing')pauseGame();});
  canvas.addEventListener('pointerdown',event=>{
    if(game.mode!=='playing')return;
    ensureAudio();const rect=canvas.getBoundingClientRect();game.pointer={active:true,id:event.pointerId,x:event.clientX-rect.left,y:event.clientY-rect.top};pulse();
  });
  const stick=$('#stickBase'),knob=$('#stickKnob');
  stick.addEventListener('pointerdown',event=>{if(game.mode!=='playing')return;event.preventDefault();stick.setPointerCapture(event.pointerId);game.pointer.id=event.pointerId;moveStick(event);});
  stick.addEventListener('pointermove',event=>{if(game.pointer.id===event.pointerId)moveStick(event);});
  function moveStick(event){const rect=stick.getBoundingClientRect();let x=event.clientX-(rect.left+rect.width/2),y=event.clientY-(rect.top+rect.height/2);const max=rect.width*.31,l=Math.hypot(x,y);if(l>max){x=x/l*max;y=y/l*max;}knob.style.transform=`translate(${x}px,${y}px)`;game.input.x=x/max;game.input.y=y/max;}
  function releaseStick(event){if(game.pointer.id===event.pointerId){game.pointer.id=null;game.input.x=0;game.input.y=0;knob.style.transform='translate(0,0)';}}
  stick.addEventListener('pointerup',releaseStick);stick.addEventListener('pointercancel',releaseStick);
  $('#touchPulse').addEventListener('pointerdown',event=>{event.preventDefault();pulse();});
  $('#touchDash').addEventListener('pointerdown',event=>{event.preventDefault();dash();});
  $('#levelSearch').addEventListener('input',event=>{game.levelQuery=event.target.value;renderLevelGrid();});
  $('#skinSelect').addEventListener('change',event=>{if(data.unlockedSkins.includes(event.target.value)){data.selectedSkin=event.target.value;persist();}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&game.mode==='playing')pauseGame();});
  window.addEventListener('resize',()=>{setCanvasSize();if(game.mode==='playing')showGameplay();});

  // Site navbar mobile menu toggle
  const siteMenu = $('#menu');
  const siteNavbar = document.querySelector('body > header .navbar');
  if (siteMenu && siteNavbar) {
    siteMenu.addEventListener('click', () => {
      siteMenu.classList.toggle('fa-times');
      siteNavbar.classList.toggle('nav-toggle');
    });
    siteNavbar.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        siteMenu.classList.remove('fa-times');
        siteNavbar.classList.remove('nav-toggle');
      });
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 768) {
        siteMenu.classList.remove('fa-times');
        siteNavbar.classList.remove('nav-toggle');
      }
    });
  }

  function boot() {
    setCanvasSize();buildObstacles();applySettings();updateMenuInfo();
    let progress=0;const loader=setInterval(()=>{progress=Math.min(100,progress+16+Math.random()*18);loadingBar.style.width=`${progress}%`;if(progress>=100){clearInterval(loader);setTimeout(()=>{loading.classList.add('done');$('#app').classList.remove('is-loading');},180);}},120);
    startRenderLoop();
  }
  boot();
})();
