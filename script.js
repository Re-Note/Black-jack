const SUITS = [
    { symbol: '♠', color: 'black' },
    { symbol: '♥', color: 'red' },
    { symbol: '♦', color: 'red' },
    { symbol: '♣', color: 'black' }
];
const VALUES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

let peer = null;
let isHost = false;
let myPeerId = '';
let myNickname = '';
let hostConn = null;
let connections = {};
let deck = [];
let turnTimerInterval = null;
let lastRenderedSecond = null;

// Web Audio API 사운드 생성기 (외부 음원 파일 불필요)
let audioCtx = null;
function getAudioContext() {
    if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) {
            audioCtx = new AudioContextClass();
        }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
    }
    return audioCtx;
}

// 1. 시작할 때 카드 배치 소리
function playDealSound() {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.08);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
}

// 2. 카드 받는 소리 (HIT)
function playHitSound() {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(560, now + 0.07);

    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
}

// 3. 5초 이하 매 초 시계 소리
function playTickSound() {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.045);

    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
}

// 4. 승리 사운드
function playWinSound() {
    const ctx = getAudioContext();
    if (!ctx) return;

    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
    notes.forEach((freq, idx) => {
        const now = ctx.currentTime + idx * 0.09;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);

        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.24);
    });
}

// 5. 패배 사운드
function playLoseSound() {
    const ctx = getAudioContext();
    if (!ctx) return;

    const notes = [349.23, 311.13, 261.63]; // F4, Eb4, C4
    notes.forEach((freq, idx) => {
        const now = ctx.currentTime + idx * 0.13;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now);

        gain.gain.setValueAtTime(0.11, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.26);
    });
}

let gameState = {
    p1: null,
    p2: null,
    spectators: [],
    turn: null,
    gameOver: true,
    turnDuration: 10,
    timeLeft: 10,
    soundEvent: null, // 'deal' | 'hit' | 'win' | 'lose' | null
    soundSeq: 0,
    message: '도전자가 입장하기를 기다리고 있습니다...'
};

let lastHandledSoundSeq = 0;

function triggerSoundEvent(eventName) {
    gameState.soundEvent = eventName;
    gameState.soundSeq = (gameState.soundSeq || 0) + 1;
}

function playLocalSoundByEvent(eventName) {
    if (eventName === 'deal') playDealSound();
    else if (eventName === 'hit') playHitSound();
    else if (eventName === 'win') playWinSound();
    else if (eventName === 'lose') playLoseSound();
}

const lobbyScreen = document.getElementById('lobby-screen');
const gameScreen = document.getElementById('game-screen');
const lobbyStatus = document.getElementById('lobby-status');

const btnHit = document.getElementById('btn-hit');
const btnStand = document.getElementById('btn-stand');
const btnStart = document.getElementById('btn-start');
const hostMatchPanel = document.getElementById('host-match-panel');
const selectP1 = document.getElementById('select-p1');
const selectP2 = document.getElementById('select-p2');
const btnApplyMatch = document.getElementById('btn-apply-match');
const timerSettingInput = document.getElementById('timer-setting-input');
const btnApplyTimer = document.getElementById('btn-apply-timer');

function generateRoomCode() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function getNickname() {
    const val = document.getElementById('nickname-input').value.trim();
    return val || `유저_${Math.floor(Math.random() * 900 + 100)}`;
}

function createPeerInstance(customId = undefined) {
    const options = {
        host: '0.peerjs.com',
        port: 443,
        path: '/',
        secure: true
    };
    return customId ? new Peer(customId, options) : new Peer(options);
}

// 1. 방 만들기 (Host)
document.getElementById('btn-create-room').addEventListener('click', () => {
    getAudioContext();
    myNickname = getNickname();
    const roomCode = generateRoomCode();
    lobbyStatus.textContent = '방을 생성하는 중...';

    peer = createPeerInstance(roomCode);

    peer.on('open', (id) => {
        isHost = true;
        myPeerId = id;
        gameState.p1 = { id, name: myNickname, hand: [], stood: false, wins: 0 };

        enterGameScreen(id);
        renderState();
    });

    peer.on('connection', (conn) => {
        conn.on('data', (data) => handleHostReceiveData(conn, data));
        conn.on('close', () => handleParticipantLeave(conn.peer));
    });

    peer.on('error', (err) => {
        console.error(err);
        lobbyStatus.textContent = '방 생성 오류: ' + err.type;
    });
});

// 2. 방 참가하기 (Guest / Spectator)
document.getElementById('btn-join-room').addEventListener('click', () => {
    getAudioContext();
    const targetRoomId = document.getElementById('room-id-input').value.trim().toUpperCase();
    if (!targetRoomId) {
        lobbyStatus.textContent = '방 코드를 입력해주세요.';
        return;
    }

    myNickname = getNickname();
    lobbyStatus.textContent = '방에 접속 중...';

    peer = createPeerInstance();
    peer.on('open', (id) => {
        myPeerId = id;
        hostConn = peer.connect(targetRoomId);

        hostConn.on('open', () => {
            hostConn.send({ type: 'JOIN', nickname: myNickname });
            enterGameScreen(targetRoomId);
        });

        hostConn.on('data', (data) => {
            if (data.type === 'STATE_UPDATE') {
                gameState = data.state;
                renderState();
            } else if (data.type === 'ROOM_FULL') {
                alert('방 정원(최대 6명)이 가득 찼습니다.');
                location.reload();
            }
        });

        hostConn.on('close', () => {
            alert('방장과의 연결이 종료되었습니다.');
            location.reload();
        });
    });

    peer.on('error', (err) => {
        console.error(err);
        lobbyStatus.textContent = '방을 찾을 수 없습니다. 코드를 다시 확인해주세요.';
    });
});

function enterGameScreen(roomId) {
    lobbyScreen.classList.add('hidden');
    gameScreen.classList.remove('hidden');
    document.getElementById('display-room-id').textContent = roomId;
}

document.getElementById('btn-copy-code').addEventListener('click', () => {
    const code = document.getElementById('display-room-id').textContent;
    navigator.clipboard.writeText(code);
    alert(`방 코드 [${code}]가 복사되었습니다!`);
});

function getAllParticipants() {
    const list = [];
    if (gameState.p1) list.push({ id: gameState.p1.id, name: gameState.p1.name, wins: gameState.p1.wins || 0 });
    if (gameState.p2) list.push({ id: gameState.p2.id, name: gameState.p2.name, wins: gameState.p2.wins || 0 });
    gameState.spectators.forEach(s => {
        list.push({ id: s.id, name: s.name, wins: s.wins || 0 });
    });
    return list;
}

function handleHostReceiveData(conn, data) {
    const senderId = conn.peer;

    if (data.type === 'JOIN') {
        const currentCount = getAllParticipants().length;
        if (currentCount >= 6) {
            conn.send({ type: 'ROOM_FULL' });
            setTimeout(() => conn.close(), 300);
            return;
        }

        connections[senderId] = { conn, nickname: data.nickname };

        if (!gameState.p1) {
            gameState.p1 = { id: senderId, name: data.nickname, hand: [], stood: false, wins: 0 };
        } else if (!gameState.p2) {
            gameState.p2 = { id: senderId, name: data.nickname, hand: [], stood: false, wins: 0 };
            gameState.message = `${data.nickname}님이 도전자로 입장했습니다! 방장이 게임을 시작할 수 있습니다.`;
        } else {
            gameState.spectators.push({ id: senderId, name: data.nickname, wins: 0 });
            gameState.message = `${data.nickname}님이 관전자로 입장했습니다.`;
        }
        broadcastState();
    }

    if (data.type === 'ACTION') {
        if (gameState.gameOver) return;
        const activePlayer = gameState.turn === 'p1' ? gameState.p1 : gameState.p2;
        if (!activePlayer || activePlayer.id !== senderId) return;

        if (data.action === 'HIT') processHit(gameState.turn);
        if (data.action === 'STAND') processStand(gameState.turn);
    }
}

function handleParticipantLeave(peerId) {
    delete connections[peerId];

    if (gameState.p1 && gameState.p1.id === peerId) {
        stopTurnTimer();
        gameState.p1 = null;
        gameState.gameOver = true;
        gameState.turn = null;
        gameState.message = 'Player 1이 퇴장했습니다. 방장이 대진을 다시 설정해주세요.';
    } else if (gameState.p2 && gameState.p2.id === peerId) {
        stopTurnTimer();
        gameState.p2 = null;
        gameState.gameOver = true;
        gameState.turn = null;
        gameState.message = 'Player 2가 퇴장했습니다. 대진을 설정하거나 도전자를 기다려주세요.';
    } else {
        gameState.spectators = gameState.spectators.filter(s => s.id !== peerId);
    }
    broadcastState();
}

function broadcastState() {
    renderState();
    Object.values(connections).forEach(({ conn }) => {
        if (conn.open) {
            conn.send({ type: 'STATE_UPDATE', state: gameState });
        }
    });
}

function stopTurnTimer() {
    if (turnTimerInterval) {
        clearInterval(turnTimerInterval);
        turnTimerInterval = null;
    }
}

function startTurnTimer() {
    stopTurnTimer();
    if (!isHost || gameState.gameOver || !gameState.turn) return;

    gameState.timeLeft = gameState.turnDuration;
    lastRenderedSecond = gameState.timeLeft;
    if (gameState.timeLeft <= 5) {
        playTickSound();
    }
    broadcastState();

    turnTimerInterval = setInterval(() => {
        if (gameState.gameOver || !gameState.turn) {
            stopTurnTimer();
            return;
        }

        gameState.timeLeft -= 1;

        if (gameState.timeLeft <= 0) {
            gameState.timeLeft = 0;
            stopTurnTimer();
            handleTimeoutWin(gameState.turn);
            return;
        }

        broadcastState();
    }, 1000);
}

function finishGameWithResult(winnerKey, baseMessage) {
    gameState.gameOver = true;
    gameState.turn = null;
    gameState.message = baseMessage;

    const p1Id = gameState.p1 ? gameState.p1.id : null;
    const p2Id = gameState.p2 ? gameState.p2.id : null;

    if (winnerKey === 'p1' && gameState.p1) {
        gameState.p1.wins = (gameState.p1.wins || 0) + 1;
    } else if (winnerKey === 'p2' && gameState.p2) {
        gameState.p2.wins = (gameState.p2.wins || 0) + 1;
    }

    // 호스트 기준 승패 소리 알림용 이벤트
    if (winnerKey === 'p1') {
        triggerSoundEvent(p1Id === myPeerId ? 'win' : (p2Id === myPeerId ? 'lose' : 'win'));
    } else if (winnerKey === 'p2') {
        triggerSoundEvent(p2Id === myPeerId ? 'win' : (p1Id === myPeerId ? 'lose' : 'win'));
    } else {
        triggerSoundEvent('deal');
    }

    broadcastState();
}

function handleTimeoutWin(timedOutKey) {
    const loser = gameState[timedOutKey];
    const winnerKey = timedOutKey === 'p1' ? 'p2' : 'p1';
    const winner = gameState[winnerKey];

    if (winner) {
        finishGameWithResult(
            winnerKey,
            `⏰ [${loser ? loser.name : '플레이어'}] 시간 초과! [${winner.name}] 승리!`
        );
    } else {
        gameState.gameOver = true;
        gameState.turn = null;
        gameState.message = '⏰ 시간 초과로 게임이 종료되었습니다.';
        broadcastState();
    }
}

btnApplyTimer.addEventListener('click', () => {
    if (!isHost) return;
    const sec = parseInt(timerSettingInput.value, 10);
    if (isNaN(sec) || sec < 3 || sec > 120) {
        alert('제한시간은 3초에서 120초 사이로 입력해주세요.');
        return;
    }

    gameState.turnDuration = sec;
    if (gameState.gameOver) {
        gameState.timeLeft = sec;
    }
    gameState.message = `턴 제한시간이 ${sec}초로 설정되었습니다.`;
    broadcastState();
});

btnApplyMatch.addEventListener('click', () => {
    if (!isHost || !gameState.gameOver) return;

    const chosenP1Id = selectP1.value;
    const chosenP2Id = selectP2.value;

    if (!chosenP1Id || !chosenP2Id || chosenP1Id === chosenP2Id) {
        alert('서로 다른 두 명의 플레이어를 선택해주세요!');
        return;
    }

    const allUsers = getAllParticipants();
    const p1User = allUsers.find(u => u.id === chosenP1Id);
    const p2User = allUsers.find(u => u.id === chosenP2Id);

    if (!p1User || !p2User) return;

    gameState.p1 = { id: p1User.id, name: p1User.name, hand: [], stood: false, wins: p1User.wins };
    gameState.p2 = { id: p2User.id, name: p2User.name, hand: [], stood: false, wins: p2User.wins };
    gameState.spectators = allUsers
        .filter(u => u.id !== chosenP1Id && u.id !== chosenP2Id)
        .map(u => ({ id: u.id, name: u.name, wins: u.wins }));

    gameState.message = `대진 변경 완료! [${p1User.name}] VS [${p2User.name}] — 새 게임을 시작하세요.`;
    broadcastState();
});

function createDeck() {
    const newDeck = [];
    for (let suit of SUITS) {
        for (let value of VALUES) {
            newDeck.push({ suit: suit.symbol, color: suit.color, value: String(value) });
        }
    }
    for (let i = newDeck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [newDeck[i], newDeck[j]] = [newDeck[j], newDeck[i]];
    }
    return newDeck;
}

function calculateScore(hand) {
    if (!Array.isArray(hand) || hand.length === 0) return 0;

    let total = 0;
    let aceCount = 0;

    for (const card of hand) {
        const val = String(card.value).toUpperCase();
        if (val === 'A') {
            aceCount += 1;
            total += 11;
        } else if (val === 'K' || val === 'Q' || val === 'J') {
            total += 10;
        } else {
            total += Number(val);
        }
    }

    while (total > 21 && aceCount > 0) {
        total -= 10;
        aceCount -= 1;
    }

    return total;
}

// 새 게임 시작
btnStart.addEventListener('click', () => {
    getAudioContext();
    if (!isHost || !gameState.p1 || !gameState.p2) return;

    deck = createDeck();
    gameState.p1.hand = [deck.pop()];
    gameState.p1.stood = false;

    gameState.p2.hand = [deck.pop()];
    gameState.p2.stood = false;

    gameState.gameOver = false;
    gameState.turn = 'p1';
    gameState.timeLeft = gameState.turnDuration;
    gameState.message = `게임 시작! [${gameState.p1.name}]님의 차례입니다.`;
    triggerSoundEvent('deal');

    broadcastState();
    startTurnTimer();
});

btnHit.addEventListener('click', () => {
    getAudioContext();
    if (gameState.gameOver) return;
    if (isHost) {
        const activePlayer = gameState.turn === 'p1' ? gameState.p1 : gameState.p2;
        if (activePlayer && activePlayer.id === myPeerId) {
            processHit(gameState.turn);
        }
    } else {
        hostConn.send({ type: 'ACTION', action: 'HIT' });
    }
});

btnStand.addEventListener('click', () => {
    getAudioContext();
    if (gameState.gameOver) return;
    if (isHost) {
        const activePlayer = gameState.turn === 'p1' ? gameState.p1 : gameState.p2;
        if (activePlayer && activePlayer.id === myPeerId) {
            processStand(gameState.turn);
        }
    } else {
        hostConn.send({ type: 'ACTION', action: 'STAND' });
    }
});

function processHit(playerKey) {
    stopTurnTimer();
    const player = gameState[playerKey];
    const opponentKey = playerKey === 'p1' ? 'p2' : 'p1';
    const opponent = gameState[opponentKey];

    player.hand.push(deck.pop());
    triggerSoundEvent('hit');
    const score = calculateScore(player.hand);

    if (score > 21) {
        finishGameWithResult(
            opponentKey,
            `💥 [${player.name}] ${score}점 초과 (BUST)! [${opponent.name}] 승리!`
        );
        return;
    }

    if (score === 21) {
        player.stood = true;
    }

    advanceTurn(playerKey);
}

function processStand(playerKey) {
    stopTurnTimer();
    gameState[playerKey].stood = true;
    advanceTurn(playerKey);
}

function advanceTurn(currentKey) {
    const p1 = gameState.p1;
    const p2 = gameState.p2;

    if (p1.stood && p2.stood) {
        stopTurnTimer();
        const s1 = calculateScore(p1.hand);
        const s2 = calculateScore(p2.hand);

        if (s1 > s2) {
            finishGameWithResult('p1', `⏹️ 양쪽 모두 STAND! [${p1.name}] 승리! (${s1} vs ${s2})`);
        } else if (s2 > s1) {
            finishGameWithResult('p2', `⏹️ 양쪽 모두 STAND! [${p2.name}] 승리! (${s2} vs ${s1})`);
        } else {
            finishGameWithResult(null, `⏹️ 양쪽 모두 STAND! 무승부! (${s1} vs ${s2})`);
        }
        return;
    }

    const nextKey = currentKey === 'p1' ? 'p2' : 'p1';
    if (!gameState[nextKey].stood) {
        gameState.turn = nextKey;
    } else {
        gameState.turn = currentKey;
    }

    const activePlayer = gameState[gameState.turn];
    gameState.message = `[${activePlayer.name}]님의 차례입니다. (HIT 또는 STAND)`;
    broadcastState();
    startTurnTimer();
}

function renderCard(card, container, animate = true) {
    const cardEl = document.createElement('div');
    cardEl.className = `card ${card.color}`;
    if (!animate) {
        cardEl.style.animation = 'none';
    }
    cardEl.innerHTML = `
        <div class="card-top">${card.value}<br>${card.suit}</div>
        <div class="card-center">${card.suit}</div>
        <div class="card-bottom">${card.value}<br>${card.suit}</div>
    `;
    container.appendChild(cardEl);
}

function renderPlayerSlot(slotPrefix, player, playerKey, isSelfSlot) {
    const nameEl = document.getElementById(`${slotPrefix}-name`);
    const scoreEl = document.getElementById(`${slotPrefix}-score`);
    const statusEl = document.getElementById(`${slotPrefix}-status`);
    const cardsEl = document.getElementById(`${slotPrefix}-cards`);

    if (player) {
        const labelSuffix = isSelfSlot ? ' (나)' : '';
        nameEl.textContent = `${player.name}${labelSuffix} · ${player.wins || 0}승`;
        scoreEl.textContent = calculateScore(player.hand);
        statusEl.textContent = player.stood
            ? 'STAND'
            : (gameState.turn === playerKey && !gameState.gameOver ? 'TURN' : '');

        const prevCardCount = cardsEl.children.length;
        const nextHand = player.hand || [];

        if (nextHand.length < prevCardCount) {
            cardsEl.innerHTML = '';
            nextHand.forEach(c => renderCard(c, cardsEl, true));
        } else if (nextHand.length > prevCardCount) {
            for (let i = prevCardCount; i < nextHand.length; i++) {
                renderCard(nextHand[i], cardsEl, true);
            }
        }
    } else {
        cardsEl.innerHTML = '';
        nameEl.textContent = '플레이어 대기 중...';
        scoreEl.textContent = '0';
        statusEl.textContent = '';
    }
}

function updateHostMatchSelectors() {
    if (!isHost) return;

    const allUsers = getAllParticipants();
    const prevP1 = gameState.p1 ? gameState.p1.id : '';
    const prevP2 = gameState.p2 ? gameState.p2.id : '';

    selectP1.innerHTML = '';
    selectP2.innerHTML = '';

    allUsers.forEach(user => {
        const opt1 = document.createElement('option');
        opt1.value = user.id;
        opt1.textContent = user.name;
        if (user.id === prevP1) opt1.selected = true;
        selectP1.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = user.id;
        opt2.textContent = user.name;
        if (user.id === prevP2) opt2.selected = true;
        selectP2.appendChild(opt2);
    });
}

function renderState() {
    const amIP1 = gameState.p1 && gameState.p1.id === myPeerId;
    const amIP2 = gameState.p2 && gameState.p2.id === myPeerId;

    // 이벤트 사운드 재생 (내 기준 승/패 반영)
    if (gameState.soundSeq && gameState.soundSeq !== lastHandledSoundSeq) {
        lastHandledSoundSeq = gameState.soundSeq;
        let ev = gameState.soundEvent;
        if (ev === 'win' && amIP2) ev = 'win';
        else if (ev === 'lose' && amIP2) ev = 'win';
        // 호스트(p1) 기준 win/lose를 p2가 반대로 듣지 않도록 보정
        if (!isHost && (gameState.soundEvent === 'win' || gameState.soundEvent === 'lose')) {
            if (amIP1) ev = gameState.soundEvent;
            else if (amIP2) ev = gameState.soundEvent === 'win' ? 'lose' : 'win';
        }
        playLocalSoundByEvent(ev);
    }

    let myRoleText = '👀 관전 모드';
    if (amIP1) myRoleText = '🎮 플레이어 1';
    else if (amIP2) myRoleText = '🎮 플레이어 2';
    if (isHost) myRoleText += ' (방장)';
    document.getElementById('my-role-badge').textContent = myRoleText;

    // 타이머 표시 및 5초 이하 매초 시계 소리
    const timerDisplay = document.getElementById('timer-display');
    const timerBadge = document.getElementById('timer-badge');
    const leftSec = gameState.timeLeft ?? gameState.turnDuration ?? 10;
    timerDisplay.textContent = leftSec;

    if (!gameState.gameOver && leftSec > 0 && leftSec <= 5 && leftSec !== lastRenderedSecond) {
        playTickSound();
    }
    lastRenderedSecond = leftSec;

    if (!gameState.gameOver && leftSec <= 5) {
        timerBadge.classList.add('urgent');
    } else {
        timerBadge.classList.remove('urgent');
    }

    document.getElementById('spectator-count').textContent = gameState.spectators.length;
    const specListEl = document.getElementById('spectator-list');
    if (gameState.spectators.length === 0) {
        specListEl.textContent = '없음';
    } else {
        specListEl.innerHTML = gameState.spectators
            .map(s => `<span class="spec-chip">${s.name}</span>`)
            .join('');
    }

    if (amIP2) {
        renderPlayerSlot('bottom', gameState.p2, 'p2', true);
        renderPlayerSlot('top', gameState.p1, 'p1', false);
    } else {
        renderPlayerSlot('bottom', gameState.p1, 'p1', amIP1);
        renderPlayerSlot('top', gameState.p2, 'p2', false);
    }

    document.getElementById('message-box').textContent = gameState.message;

    const isMyTurn = !gameState.gameOver && (
        (gameState.turn === 'p1' && amIP1) ||
        (gameState.turn === 'p2' && amIP2)
    );

    btnHit.disabled = !isMyTurn;
    btnStand.disabled = !isMyTurn;

    if (isHost) {
        btnStart.classList.remove('hidden');
        btnStart.disabled = !gameState.gameOver || !gameState.p1 || !gameState.p2;

        if (gameState.gameOver && getAllParticipants().length >= 2) {
            hostMatchPanel.classList.remove('hidden');
            updateHostMatchSelectors();
        } else {
            hostMatchPanel.classList.add('hidden');
        }
    }
}