//dom element references
const rollBtn = document.querySelector('.dice.roll');
const diceCube = rollBtn ? rollBtn.querySelector('.dice-cube') : null;
const diceContainer = document.querySelector('.dice-container');
const diceDiv = document.getElementById('diceResult');
const startBtn = document.getElementById('startNextDelveBtn');
const startDelveBtn = document.getElementById('createDelve');

//resting orientation of each face. spins continue from here instead of resetting to 0
const FACE_ROTATIONS = {
	1: { x: 0, y: 0 },
	2: { x: -90, y: 0 },
	3: { x: 0, y: -90 },
	4: { x: 0, y: 90 },
	5: { x: 90, y: 0 },
	6: { x: 180, y: 0 },
};

let currentRotation = { x: 0, y: 0 };
let activeSpin = null;
let rollSequenceId = 0;
let duplicateFrame = 0;
let duplicateEpoch = 0;

//how many duplicate cubes share one canvas pass
const DUPLICATE_WAVE = 24;

//cube faces in a y-up space. opposites sum to 7, matching the css die
const CUBE_PIPS = {
	1: [[0.5, 0.5]],
	2: [[0.28, 0.28], [0.72, 0.72]],
	3: [[0.28, 0.28], [0.5, 0.5], [0.72, 0.72]],
	4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
	5: [[0.28, 0.28], [0.72, 0.28], [0.5, 0.5], [0.28, 0.72], [0.72, 0.72]],
	6: [[0.3, 0.22], [0.7, 0.22], [0.3, 0.5], [0.7, 0.5], [0.3, 0.78], [0.7, 0.78]],
};
const CUBE_FACES = [
	{ value: 1, n: [0, 0, 1], corners: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
	{ value: 6, n: [0, 0, -1], corners: [[-1, -1, -1], [-1, 1, -1], [1, 1, -1], [1, -1, -1]] },
	{ value: 2, n: [0, 1, 0], corners: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]] },
	{ value: 5, n: [0, -1, 0], corners: [[-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]] },
	{ value: 3, n: [1, 0, 0], corners: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
	{ value: 4, n: [-1, 0, 0], corners: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
];
const CUBE_SHOW = {
	1: { x: 0, y: 0 },
	2: { x: 90, y: 0 },
	3: { x: 0, y: -90 },
	4: { x: 0, y: 90 },
	5: { x: -90, y: 0 },
	6: { x: 180, y: 0 },
};

//remove delveID on page load and setup listeners
document.addEventListener('DOMContentLoaded', () => {
	sessionStorage.removeItem('delveID');
	attachEventListeners();
});

//attach event listeners
function attachEventListeners() {
	//start next delve button
	if (startBtn) {
		startBtn.addEventListener('click', () => {
			startBtn.classList.add('d-none');
			sessionStorage.removeItem('delveID');
			sessionStorage.removeItem('maxHealth');
			rollBtn.disabled = false;
			rollBtn.classList.remove('disabled');
			animateDiceRollSequence();
		});
	}

	//roll button
	rollBtn.addEventListener('click', triggerDelveAction);
}

function wait(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

//keep the same facing while dropping extra full turns
function unwindAngle(angle) {
	const wrapped = angle % 360;
	return wrapped < 0 ? wrapped + 360 : wrapped;
}

//next angle that matches the target face and keeps spinning forward
function nextSpinAngle(current, target, minTravel) {
	let angle = target;
	while (angle < current + minTravel) angle += 360;
	return angle;
}

function applyRotation(x, y) {
	currentRotation = { x, y };
	if (diceCube) diceCube.style.transform = `rotateX(${x}deg) rotateY(${y}deg)`;
}

//map dice face number to css rotation
function rollDiceToFace(number) {
	const face = FACE_ROTATIONS[number] || FACE_ROTATIONS[1];
	applyRotation(unwindAngle(face.x), unwindAngle(face.y));
}

//drop duplicate cubes from an interrupted roll
function clearGhostDice() {
	duplicateEpoch += 1;
	if (duplicateFrame) cancelAnimationFrame(duplicateFrame);
	duplicateFrame = 0;
	document.querySelectorAll('.dice-canvas').forEach((node) => node.remove());
}

//same easing as the css cube, solved for y at time t
function spinEase(t) {
	const cx = 0.9;
	const bx = -1.2;
	const ax = 1 - cx - bx;
	const cy = 1.65;
	const by = -0.3;
	const ay = 1 - cy - by;
	const sampleX = (u) => ((ax * u + bx) * u + cx) * u;
	const sampleDX = (u) => (3 * ax * u + 2 * bx) * u + cx;
	let u = t;
	for (let i = 0; i < 5; i++) {
		const dx = sampleDX(u);
		if (Math.abs(dx) < 1e-4) break;
		u -= (sampleX(u) - t) / dx;
	}
	u = Math.min(1, Math.max(0, u));
	return ((ay * u + by) * u + cy) * u;
}

//seat each copy on a ring around the main die
function ghostSlot(index, total) {
	const perRing = total > 24 ? 12 : total > 10 ? 8 : Math.max(total, 1);
	const ring = Math.floor(index / perRing);
	const indexOnRing = index % perRing;
	const onThisRing = Math.min(perRing, total - ring * perRing);
	const rings = Math.max(1, Math.ceil(total / perRing));
	const limit = Math.min(210, Math.max(128, window.innerWidth * 0.34));
	const step = rings <= 1 ? 0 : (limit - 112) / (rings - 1);
	const radius = 112 + ring * step;
	const angle = (Math.PI * 2 * indexOnRing) / onThisRing - Math.PI / 2 + ring * 0.42;
	const scale = Math.max(0.4, 0.82 - ring * 0.09);

	return {
		x: Math.round(Math.cos(angle) * radius),
		y: Math.round(Math.sin(angle) * radius * 0.64),
		scale: Math.round(scale * 100) / 100,
	};
}

//keep the cascade short no matter how many copies share a wave
function duplicateStagger(index, total) {
	if (total <= 1) return 0;
	const spread = Math.min(640, 80 + total * 18);
	return Math.round((spread * index) / (total - 1));
}

//spin the real cube onto a face
function spinCube(cube, faceNumber, duration, from) {
	if (!cube) return Promise.resolve(false);

	const face = FACE_ROTATIONS[Number(faceNumber)] || FACE_ROTATIONS[1];
	const fromX = from.x;
	const fromY = from.y;
	const nextX = nextSpinAngle(fromX, face.x, 720);
	const nextY = nextSpinAngle(fromY, face.y, 720);

	if (activeSpin) activeSpin.cancel();

	cube.classList.add('is-spinning');
	const animation = cube.animate(
		[
			{ transform: `rotateX(${fromX}deg) rotateY(${fromY}deg)` },
			{ transform: `rotateX(${nextX}deg) rotateY(${nextY}deg)` },
		],
		{
			duration,
			easing: 'cubic-bezier(0.3, 0.55, 0.2, 1)',
			fill: 'both',
		}
	);
	activeSpin = animation;

	return animation.finished
		.then(() => {
			cube.classList.remove('is-spinning');
			if (activeSpin !== animation) return false;
			const landedX = unwindAngle(nextX);
			const landedY = unwindAngle(nextY);
			//commit the landed pose before cancelling so the cube does not snap back
			cube.style.transform = `rotateX(${landedX}deg) rotateY(${landedY}deg)`;
			animation.cancel();
			activeSpin = null;
			applyRotation(landedX, landedY);
			return true;
		})
		.catch(() => {
			cube.classList.remove('is-spinning');
			return false;
		});
}

//spin from the current face and finish already showing `face`
function spinToFace(faceNumber, duration) {
	if (!diceCube) return Promise.resolve(false);
	return spinCube(diceCube, faceNumber, duration, { x: currentRotation.x, y: currentRotation.y });
}

const rotA = [0, 0, 0];
const rotB = [0, 0, 0];

function rotatePoint(x, y, z, cosX, sinX, cosY, sinY, out) {
	const x1 = x * cosY + z * sinY;
	const z1 = -x * sinY + z * cosY;
	out[0] = x1;
	out[1] = y * cosX - z1 * sinX;
	out[2] = y * sinX + z1 * cosX;
}

const cubeScratch = Array.from({ length: 6 }, () => ({
	pts: [
		{ x: 0, y: 0 },
		{ x: 0, y: 0 },
		{ x: 0, y: 0 },
		{ x: 0, y: 0 },
	],
	depth: 0,
	light: 0,
	value: 1,
}));
const cubeOrder = [0, 1, 2, 3, 4, 5];

function drawDuplicateCube(ctx, die, elapsed, duration) {
	const local = elapsed <= die.delay ? 0 : Math.min(1, (elapsed - die.delay) / duration);
	const eased = local <= 0 ? 0 : local >= 1 ? 1 : spinEase(local);
	const rx = die.phase + (die.endX - die.phase) * eased;
	const ry = die.phase + (die.endY - die.phase) * eased;
	const radX = (rx * Math.PI) / 180;
	const radY = (ry * Math.PI) / 180;
	const cosX = Math.cos(radX);
	const sinX = Math.sin(radX);
	const cosY = Math.cos(radY);
	const sinY = Math.sin(radY);
	let shown = 0;

	for (let i = 0; i < CUBE_FACES.length; i++) {
		const face = CUBE_FACES[i];
		rotatePoint(face.n[0], face.n[1], face.n[2], cosX, sinX, cosY, sinY, rotA);
		if (rotA[2] <= 0.05) continue;
		const item = cubeScratch[shown];
		cubeOrder[shown] = shown;
		item.value = face.value;
		item.light = rotA[2] * 0.22 + rotA[1] * 0.08;
		item.depth = 0;
		const pts = item.pts;
		for (let c = 0; c < 4; c++) {
			const corner = face.corners[c];
			rotatePoint(corner[0], corner[1], corner[2], cosX, sinX, cosY, sinY, rotB);
			const perspective = 5.5 / (5.5 - rotB[2]);
			pts[c].x = die.ox + rotB[0] * perspective * die.size;
			pts[c].y = die.oy - rotB[1] * perspective * die.size;
			item.depth += rotB[2];
		}
		shown += 1;
	}

	for (let i = 1; i < shown; i++) {
		const key = cubeOrder[i];
		let j = i - 1;
		while (j >= 0 && cubeScratch[cubeOrder[j]].depth > cubeScratch[key].depth) {
			cubeOrder[j + 1] = cubeOrder[j];
			j -= 1;
		}
		cubeOrder[j + 1] = key;
	}

	for (let i = 0; i < shown; i++) {
		const item = cubeScratch[cubeOrder[i]];
		const pts = item.pts;
		const shade = Math.max(186, Math.min(255, 236 + item.light * 70));
		ctx.beginPath();
		ctx.moveTo(pts[0].x, pts[0].y);
		ctx.lineTo(pts[1].x, pts[1].y);
		ctx.lineTo(pts[2].x, pts[2].y);
		ctx.lineTo(pts[3].x, pts[3].y);
		ctx.closePath();
		ctx.fillStyle = `rgb(${shade | 0}, ${shade | 0}, ${shade | 0})`;
		ctx.fill();
		ctx.strokeStyle = '#d5d5d5';
		ctx.lineWidth = 1.5;
		ctx.stroke();

		const pips = CUBE_PIPS[item.value];
		const edge = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
		const radius = Math.max(1.5, edge * 0.1);
		ctx.fillStyle = '#161616';
		for (let p = 0; p < pips.length; p++) {
			const pip = pips[p];
			const x = pts[0].x + (pts[1].x - pts[0].x) * pip[0] + (pts[3].x - pts[0].x) * pip[1];
			const y = pts[0].y + (pts[1].y - pts[0].y) * pip[0] + (pts[3].y - pts[0].y) * pip[1];
			ctx.beginPath();
			ctx.arc(x, y, radius, 0, Math.PI * 2);
			ctx.fill();
		}
	}
}

//one canvas draws every duplicate cube, so the page is not stacking css 3d layers
function playDuplicateCanvas(faces, duration, sequenceId) {
	if (!diceContainer || !faces.length) return Promise.resolve(true);

	const epoch = duplicateEpoch;
	const rect = diceContainer.getBoundingClientRect();
	const originX = rect.left + rect.width / 2;
	const originY = rect.top + rect.height / 2;
	const dice = faces.map((faceNumber, index) => {
		const face = Math.min(6, Math.max(1, Number(faceNumber) || 1));
		const show = CUBE_SHOW[face];
		const slot = ghostSlot(index, faces.length);
		const phase = (index % 4) * 90;
		return {
			ox: slot.x,
			oy: slot.y,
			size: 30 * slot.scale,
			delay: duplicateStagger(index, faces.length),
			phase,
			endX: nextSpinAngle(phase, show.x, 720),
			endY: nextSpinAngle(phase, show.y, 720),
		};
	});

	let reach = 90;
	for (let i = 0; i < dice.length; i++) {
		reach = Math.max(reach, Math.hypot(dice[i].ox, dice[i].oy) + dice[i].size * 2.2);
	}
	const cssSize = Math.ceil(reach * 2);
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const canvas = document.createElement('canvas');
	canvas.className = 'dice-canvas';
	canvas.width = Math.ceil(cssSize * dpr);
	canvas.height = Math.ceil(cssSize * dpr);
	canvas.style.width = `${cssSize}px`;
	canvas.style.height = `${cssSize}px`;
	canvas.style.left = `${Math.round(originX - cssSize / 2)}px`;
	canvas.style.top = `${Math.round(originY - cssSize / 2)}px`;
	document.body.appendChild(canvas);

	const ctx = canvas.getContext('2d');
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.lineJoin = 'round';
	const center = cssSize / 2;
	for (let i = 0; i < dice.length; i++) {
		dice[i].ox += center;
		dice[i].oy += center;
	}

	let maxDelay = 0;
	for (let i = 0; i < dice.length; i++) maxDelay = Math.max(maxDelay, dice[i].delay);
	const started = performance.now();

	return new Promise((resolve) => {
		const step = (now) => {
			if (epoch !== duplicateEpoch || sequenceId !== rollSequenceId) {
				resolve(false);
				return;
			}
			const elapsed = now - started;
			ctx.clearRect(0, 0, cssSize, cssSize);
			for (let i = 0; i < dice.length; i++) drawDuplicateCube(ctx, dice[i], elapsed, duration);
			if (elapsed >= duration + maxDelay) {
				resolve(true);
				return;
			}
			duplicateFrame = requestAnimationFrame(step);
		};
		duplicateFrame = requestAnimationFrame(step);
	});
}

//play duplicate faces together, in full-length waves once the fan is full
async function playDuplicates(faces, duration, sequenceId) {
	for (let start = 0; start < faces.length; start += DUPLICATE_WAVE) {
		if (sequenceId !== rollSequenceId) return false;

		const wave = faces.slice(start, start + DUPLICATE_WAVE);
		const landed = await playDuplicateCanvas(wave, duration, sequenceId);
		if (sequenceId !== rollSequenceId) return false;
		if (!landed) return false;

		const more = start + DUPLICATE_WAVE < faces.length;
		if (!more) break;

		await wait(360);
		if (sequenceId !== rollSequenceId) return false;
		clearGhostDice();
	}

	return true;
}

//animate dice roll sequence
async function animateDiceRollSequence(rolls = [], summaryText = '', outcomeMessage = '', onComplete = null) {
	const sequenceId = ++rollSequenceId;
	const animationDuration = 1800;
	const settlePause = 450;
	clearGhostDice();

	rollBtn.disabled = true;
	rollBtn.classList.add('disabled');

	//show initial message if no rolls
	if (!Array.isArray(rolls) || rolls.length === 0) {
		diceDiv.innerHTML = `
      <div class="result-card p-4 text-center" style="min-height: 200px;">
        <h5 class="result-title">Roll Summary</h5>
        <p class="result-summary mb-2">Nothing has happened yet.</p>
        <p class="result-outcome">Click the dice to begin.</p>
      </div>`;
		rollBtn.disabled = false;
		rollBtn.classList.remove('disabled');
		return;
	}

	//the main die rolls the first face. copies roll at the same time, each for the full spin
	const [mainLanded, duplicatesLanded] = await Promise.all([
		spinToFace(rolls[0], animationDuration),
		playDuplicates(rolls.slice(1), animationDuration, sequenceId),
	]);
	if (sequenceId !== rollSequenceId) return;
	if (!mainLanded || !duplicatesLanded) {
		clearGhostDice();
		return;
	}
	await wait(settlePause);
	if (sequenceId !== rollSequenceId) return;
	clearGhostDice();

	//show results after the last face has settled
	diceDiv.innerHTML = `
      <div class="result-card p-4 text-center" style="min-height: 200px;">
        <h5 class="result-title">Roll Summary</h5>
        <p class="result-summary mb-2">${summaryText || 'No summary available.'}</p>
        <p class="result-outcome">${outcomeMessage || 'No outcome provided.'}</p>
      </div>`;

	const lastRollValue = parseInt(sessionStorage.getItem('lastRollValue'));
	if (!isNaN(lastRollValue)) {
		showDamage(lastRollValue);
		sessionStorage.removeItem('lastRollValue');
	}

	if (!outcomeMessage.toLowerCase().includes('success') && !outcomeMessage.toLowerCase().includes('boo')) {
		rollBtn.disabled = false;
		rollBtn.classList.remove('disabled');
	}

	if (typeof onComplete === 'function') onComplete();
}

//handle delve action api response
function handleDelveActionResponse(status, data) {
	const raw = data?.raw || data?.currentInstance?.raw;
	if (status !== 200 || !raw?.baseRolls) {
		diceDiv.innerHTML = `<div class="text-danger text-center">Failed to load or parse dice data.</div>`;
		return;
	}

	const rolls = raw.baseRolls;
	const rolledSummary = data.rolled || data?.currentInstance?.rolled || 'No roll summary available.';
	const resultMsg = data.message || data?.currentInstance?.message || '';

	if (typeof raw.rollResult === 'number') {
		sessionStorage.setItem('lastRollValue', raw.rollResult);
	}

	animateDiceRollSequence(rolls, rolledSummary, resultMsg, () => {
		showRollEffects({
			duplicationCount: raw.duplicationCount || 0,
			isCrit: raw.isCrit || false,
		});

		const stats = data?.stats || data?.currentInstance?.stats;
		if (stats?.status === 'completed') {
			if (resultMsg.toLowerCase().includes('success')) {
				playMonsterDeathAnimation();
			}

			setTimeout(() => {
				const overlay = document.getElementById('delveStartOverlay');
				const nextBtn = document.getElementById('startNextDelveBtn');
				let outcome = 'default';
				if (resultMsg.toLowerCase().includes('success')) outcome = 'win';
				else if (resultMsg.toLowerCase().includes('boo')) outcome = 'lose';
				setNextDelveButtonText(outcome);

				if (overlay && nextBtn) {
					overlay.classList.remove('d-none');
					nextBtn.classList.remove('d-none');
				}

				rollBtn.disabled = true;
				rollBtn.classList.add('disabled');
			}, 1800);
		}

		loadDelveInfo();
	});
}

//trigger delve action
function triggerDelveAction() {
	const delveId = sessionStorage.getItem('delveID');
	if (!token || !delveId) {
		diceDiv.innerHTML = `<div class="text-danger text-center">Missing token, user ID, or delve ID.</div>`;
		return;
	}
	fetchMethod(`${currentUrl}/api/delve/${delveId}/action`, handleDelveActionResponse, 'PUT', null, token);
}

//floating damage number
function showDamage(damageAmount) {
	const container = document.querySelector('.monster-display');
	const monsterImg = document.getElementById('monsterImage');
	if (!container || !monsterImg) return;

	const damage = document.createElement('div');
	damage.className = 'damage-float';
	damage.textContent = `-${damageAmount}`;

	const rect = monsterImg.getBoundingClientRect();
	const offsetX = Math.random() * (rect.width - 40);
	const offsetY = Math.random() * (rect.height - 40);

	damage.style.left = `${offsetX}px`;
	damage.style.top = `${offsetY}px`;

	container.appendChild(damage);
	setTimeout(() => damage.remove(), 3000);
}

//set next delve button text
function setNextDelveButtonText(outcome) {
	const nextBtn = document.getElementById('statusMessage');
	if (!nextBtn) return;
	if (outcome === 'win') nextBtn.textContent = 'Victory! Continue to Next Delve';
	else if (outcome === 'lose') nextBtn.textContent = 'Defeated... Try Again?';
	else nextBtn.textContent = 'Start Next Delve';
}

//monster death animation
function playMonsterDeathAnimation() {
	const monsterImg = document.getElementById('monsterImage');
	if (monsterImg) monsterImg.classList.add('monster-death');
}

//show crit and duplicate roll effects
function showRollEffects({ duplicationCount = 0, isCrit = false }) {
	const container = document.querySelector('.dice-container');
	if (!container) return;

	if (duplicationCount > 0) {
		const duplicate = document.createElement('div');
		duplicate.className = 'dup-float';
		duplicate.textContent =
			duplicationCount === 1 ? 'DUPLICATE! ✵' : `DUPLICATE ×${duplicationCount}! ✵`;
		container.appendChild(duplicate);
		setTimeout(() => duplicate.remove(), 2500);
	}

	if (isCrit) {
		const crit = document.createElement('div');
		crit.className = 'crit-float';
		crit.textContent = 'CRITICAL! ☠︎︎';
		container.appendChild(crit);
		setTimeout(() => crit.remove(), 3000);
	}
}
