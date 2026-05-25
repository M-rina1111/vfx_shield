import * as THREE from 'three';
import GUI from 'lil-gui';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050505);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.z = 5;
camera.position.y = 1;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const gridHelper = new THREE.GridHelper(10, 20, 0x00aaff, 0x222222);
gridHelper.position.y = -2;
scene.add(gridHelper);

const geometry = new THREE.SphereGeometry(2, 64, 64);

// 最大5つの波紋を記憶する配列
const MAX_RIPPLES = 5;
const hitPositionsArray = [];
const hitTimesArray = [];
for (let i = 0; i < MAX_RIPPLES; i++) {
  hitPositionsArray.push(new THREE.Vector3(0, 0, 0));
  hitTimesArray.push(999.0);
}

// ----------------------------------------------------
// ✨ 頂点シェーダー
// ----------------------------------------------------
const vertexShader = `
  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec2 vUv;

  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vPosition = worldPosition.xyz;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

// ----------------------------------------------------
// ✨ フラグメントシェーダー
// ----------------------------------------------------
const fragmentShader = `
  uniform vec3 glowColor;
  uniform float rimPower;
  uniform float rimIntensity;
  uniform float hexScale;
  
  uniform float uTime;
  uniform float noiseScale;
  uniform float noiseRoughness;
  uniform float noiseLacunarity;

  // ★ 配列で受け取る
  #define MAX_RIPPLES 5
  uniform vec3 hitPositions[MAX_RIPPLES]; 
  uniform float hitTimes[MAX_RIPPLES];

  uniform float hitDistortion;
  uniform float hitMaxRadius;
  uniform float hitRingWidth;

  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec2 vUv;

  // --------------------------------------
  // ノイズと六角形の関数
  vec4 permute(vec4 x){return mod(((x*34.0)+1.0)*x, 289.0);}
  vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314 * r;}
  float snoise(vec3 v){ 
    const vec2  C = vec2(1.0/6.0, 1.0/3.0) ;
    const vec4  D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i  = floor(v + dot(v, C.yyy) );
    vec3 x0 = v - i + dot(i, C.xxx) ;
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min( g.xyz, l.zxy );
    vec3 i2 = max( g.xyz, l.zxy );
    vec3 x1 = x0 - i1 + 1.0 * C.xxx;
    vec3 x2 = x0 - i2 + 2.0 * C.xxx;
    vec3 x3 = x0 - 1.0 + 3.0 * C.xxx;
    i = mod(i, 289.0 ); 
    vec4 p = permute( permute( permute( i.z + vec4(0.0, i1.z, i2.z, 1.0 )) + i.y + vec4(0.0, i1.y, i2.y, 1.0 )) + i.x + vec4(0.0, i1.x, i2.x, 1.0 ));
    float n_ = 1.0/7.0;
    vec3  ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z *ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_ );
    vec4 x = x_ *ns.x + ns.yyyy;
    vec4 y = y_ *ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4( x.xy, y.xy );
    vec4 b1 = vec4( x.zw, y.zw );
    vec4 s0 = floor(b0)*2.0 + 1.0;
    vec4 s1 = floor(b1)*2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy ;
    vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww ;
    vec3 p0 = vec3(a0.xy,h.x);
    vec3 p1 = vec3(a0.zw,h.y);
    vec3 p2 = vec3(a1.xy,h.z);
    vec3 p3 = vec3(a1.zw,h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2, p2), dot(p3,p3)));
    p0 *= norm.x;  p1 *= norm.y;  p2 *= norm.z;  p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
    m = m * m;
    return 42.0 * dot( m*m, vec4( dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3) ) );
  }

  float fbm(vec3 p) {
    float value = 0.0;
    float amp = 1.0;
    float freq = noiseScale;
    for(int i = 0; i < 2; i++) {
        value += amp * snoise(p * freq);
        amp *= noiseRoughness;
        freq *= noiseLacunarity;
    }
    return value;
  }

  float hex(vec2 uv) {
    uv.x *= 2.0; 
    vec2 r = vec2(1.0, 1.732);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    float d = max(abs(gv.x), dot(abs(gv), normalize(r)));
    return smoothstep(0.4, 0.5, d);
  }
  // --------------------------------------

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 viewDir = normalize(cameraPosition - vPosition);

    vec3 noisePos = vPosition + vec3(0.0, uTime * 0.5, uTime * 0.2);
    float n = fbm(noisePos);
    vec3 distortedNormal = normalize(normal + n * 0.5);

    float rim = 1.0 - max(dot(viewDir, distortedNormal), 0.0);
    float rimGlow = pow(rim, rimPower) * rimIntensity;
    float hexLine = hex(vUv * hexScale + n * 0.1);
    float noiseWave = smoothstep(-0.5, 0.5, n);

    float totalHitEffect = 0.0;
    for(int i = 0; i < MAX_RIPPLES; i++) {
        float t = hitTimes[i];
        if (t < 1.0) {
            float distToHit = distance(vPosition, hitPositions[i]) + (n * hitDistortion);
            float rippleRadius = t * hitMaxRadius;
            float ring = smoothstep(hitRingWidth, 0.0, abs(distToHit - rippleRadius));
            float fadeOut = max(0.0, 1.0 - t);
            totalHitEffect += ring * fadeOut * 5.0;
        }
    }

    float finalIntensity = (rimGlow + (hexLine * (rim + 0.1))) * (0.4 + noiseWave * 0.6) + totalHitEffect;

    gl_FragColor = vec4(glowColor * finalIntensity, finalIntensity);
  }
`;

// ----------------------------------------------------
// ✨ マテリアル設定
// ----------------------------------------------------
const material = new THREE.ShaderMaterial({
  vertexShader: vertexShader,
  fragmentShader: fragmentShader,
  uniforms: {
    glowColor: { value: new THREE.Color(0x00aaff) },
    rimPower: { value: 1.5 },
    rimIntensity: { value: 2.5 },
    hexScale: { value: 20.0 },
    uTime: { value: 0.0 },
    noiseScale: { value: 5.0 },
    noiseRoughness: { value: 0.5 },
    noiseLacunarity: { value: 2.0 },

    hitPositions: { value: hitPositionsArray },
    hitTimes: { value: hitTimesArray },
    hitDistortion: { value: 0.2 },
    hitMaxRadius: { value: 3.0 },
    hitRingWidth: { value: 0.1 }
  },
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});

const sphere = new THREE.Mesh(geometry, material);
scene.add(sphere);

// ----------------------------------------------------
// 🎛️ UIパネルの設定
// ----------------------------------------------------
const gui = new GUI();
const shieldParams = { color: '#00aaff' };

gui.addColor(shieldParams, 'color').onChange((value) => {
  material.uniforms.glowColor.value.set(value);
}).name('Shield Color');

gui.add(material.uniforms.rimPower, 'value', 0.1, 5.0).name('フチの細さ(Power)');
gui.add(material.uniforms.rimIntensity, 'value', 0.1, 5.0).name('光の強さ(Intensity)');
gui.add(material.uniforms.hexScale, 'value', 5.0, 50.0).name('六角形の細かさ(Scale)');

const folderNoise = gui.addFolder('ノイズテクスチャ (Blender風)');
folderNoise.add(material.uniforms.noiseScale, 'value', 0.1, 10.0).name('スケール');
folderNoise.add(material.uniforms.noiseRoughness, 'value', 0.0, 1.0).name('粗さ');
folderNoise.add(material.uniforms.noiseLacunarity, 'value', 1.0, 5.0).name('空隙性');

const folderHit = gui.addFolder('ヒットエフェクト (波紋)');
folderHit.add(material.uniforms.hitDistortion, 'value', 0.0, 2.0).name('波紋の歪み');
folderHit.add(material.uniforms.hitMaxRadius, 'value', 0.5, 10.0).name('伝播する距離');
folderHit.add(material.uniforms.hitRingWidth, 'value', 0.01, 1.0).name('波紋の太さ');


// ----------------------------------------------------
// 💥 マウスクリックで波紋（Raycaster）
// ----------------------------------------------------
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();

let currentRippleIndex = 0;

window.addEventListener('pointerdown', (event) => {
  mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const intersects = raycaster.intersectObject(sphere);

  if (intersects.length > 0) {
    hitPositionsArray[currentRippleIndex].copy(intersects[0].point);
    hitTimesArray[currentRippleIndex] = 0.0;
    currentRippleIndex = (currentRippleIndex + 1) % MAX_RIPPLES;
  }
});


// ----------------------------------------------------
// ⏱️ アニメーションループ
// ----------------------------------------------------
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);

  material.uniforms.uTime.value = clock.getElapsedTime();

  for (let i = 0; i < MAX_RIPPLES; i++) {
    if (hitTimesArray[i] < 1.0) {
      hitTimesArray[i] += 0.02; // 波紋が広がるスピード
    }
  }

  sphere.rotation.x += 0.005;
  sphere.rotation.y += 0.005;

  renderer.render(scene, camera);
}
animate();


// ----------------------------------------------------
// 🪟 画面サイズが変わった時の対応
// ----------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
