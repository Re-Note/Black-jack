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

let gameState = {
    p1: null, // { id, name, hand: [], stood: false, wins: 0 }
    p2: null, // { id, name, hand: [], stood: false, wins: 0 }
    spectators: [], // [{ id, name, wins: 0 }]
    turn: null, // 'p1' | 'p2'
    gameOver: true,
    turnDuration: 10, // 기본 10초
    timeLeft: 10,
    message: '도전자가 입장하기를 기다리고 있습니다...'
};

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

// [호스트 전용] 클라이언트 메시지 처리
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

// [호스트 전용] 유저 퇴장 처리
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

// [호스트 전용] 턴 타이머 제어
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

// [호스트 전용] 시간 초과 시 현재 턴 유저 패배, 상대 승리
function handleTimeoutWin(timedOutKey) {
    const loser = gameState[timedOutKey];
    const winnerKey = timedOutKey === 'p1' ? 'p2' : 'p1';
    const winner = gameState[winnerKey];

    gameState.gameOver = true;
    gameState.turn = null;

    if (winner) {
        winner.wins = (winner.wins || 0) + 1;
        gameState.message = `⏰ [${loser ? loser.name : '플레이어'}] 시간 초과! [${winner.name}] 승리!`;
    } else {
        gameState.message = `⏰ 시간 초과로 게임이 종료되었습니다.`;
    }

    broadcastState();
}

// [호스트 전용] 타이머 제한시간 설정 적용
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

// [호스트 전용] 대진표(선수) 변경 적용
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

    broadcastState();
    startTurnTimer();
});

btnHit.addEventListener('click', () => {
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

// [호스트 전용] HIT 처리
function processHit(playerKey) {
    stopTurnTimer();
    const player = gameState[playerKey];
    const opponentKey = playerKey === 'p1' ? 'p2' : 'p1';
    const opponent = gameState[opponentKey];

    player.hand.push(deck.pop());
    const score = calculateScore(player.hand);

    if (score > 21) {
        gameState.gameOver = true;
        gameState.turn = null;
        opponent.wins = (opponent.wins || 0) + 1;
        gameState.message = `💥 [${player.name}] ${score}점 초과 (BUST)! [${opponent.name}] 승리!`;
        broadcastState();
        return;
    }

    advanceTurn(playerKey);
}

// [호스트 전용] STAND 처리
function processStand(playerKey) {
    stopTurnTimer();
    gameState[playerKey].stood = true;
    advanceTurn(playerKey);
}

// [호스트 전용] 다음 턴 결정 및 승패 판정
function advanceTurn(currentKey) {
    const p1 = gameState.p1;
    const p2 = gameState.p2;

    if (p1.stood && p2.stood) {
        stopTurnTimer();
        const s1 = calculateScore(p1.hand);
        const s2 = calculateScore(p2.hand);
        gameState.gameOver = true;
        gameState.turn = null;

        if (s1 > s2) {
            p1.wins = (p1.wins || 0) + 1;
            gameState.message = `⏹️ 양쪽 모두 STAND! [${p1.name}] 승리! (${s1} vs ${s2})`;
        } else if (s2 > s1) {
            p2.wins = (p2.wins || 0) + 1;
            gameState.message = `⏹️ 양쪽 모두 STAND! [${p2.name}] 승리! (${s2} vs ${s1})`;
        } else {
            gameState.message = `⏹️ 양쪽 모두 STAND! 무승부! (${s1} vs ${s2})`;
        }
        broadcastState();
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

        // 새 게임 시작 등으로 패가 초기화되거나 줄어든 경우에만 전체 다시 그리기
        if (nextHand.length < prevCardCount) {
            cardsEl.innerHTML = '';
            nextHand.forEach(c => renderCard(c, cardsEl, true));
        } else if (nextHand.length > prevCardCount) {
            // 기존 카드는 유지하고 새로 뽑힌 카드만 애니메이션과 함께 추가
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

    let myRoleText = '👀 관전 모드';
    if (amIP1) myRoleText = '🎮 플레이어 1';
    else if (amIP2) myRoleText = '🎮 플레이어 2';
    if (isHost) myRoleText += ' (방장)';
    document.getElementById('my-role-badge').textContent = myRoleText;

    // 타이머 표시 업데이트
    const timerDisplay = document.getElementById('timer-display');
    const timerBadge = document.getElementById('timer-badge');
    const leftSec = gameState.timeLeft ?? gameState.turnDuration ?? 10;
    timerDisplay.textContent = leftSec;
    if (!gameState.gameOver && leftSec <= 3) {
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