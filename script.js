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
let hostConn = null; // 게스트일 때 방장과의 연결
let connections = {}; // 호스트일 때 모든 참가자 연결 목록 { peerId: { conn, nickname } }
let deck = [];

// 방 전체 공유 상태 (호스트가 관리하고 모든 클라이언트에 브로드캐스트)
let gameState = {
    p1: null, // { id, name, hand: [], stood: false, wins: 0 }
    p2: null, // { id, name, hand: [], stood: false, wins: 0 }
    spectators: [], // 최대 4명: [{ id, name }]
    turn: null, // 'p1' 또는 'p2'
    gameOver: true,
    message: '도전자가 입장하기를 기다리고 있습니다...'
};

// DOM 참조
const lobbyScreen = document.getElementById('lobby-screen');
const gameScreen = document.getElementById('game-screen');
const lobbyStatus = document.getElementById('lobby-status');

const btnHit = document.getElementById('btn-hit');
const btnStand = document.getElementById('btn-stand');
const btnStart = document.getElementById('btn-start');
const btnSwap = document.getElementById('btn-swap');

// 짧은 6자리 방 코드 생성
function generateRoomCode() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function getNickname() {
    const val = document.getElementById('nickname-input').value.trim();
    return val || `유저_${Math.floor(Math.random() * 900 + 100)}`;
}

// 1. 방 만들기 (Host)
document.getElementById('btn-create-room').addEventListener('click', () => {
    myNickname = getNickname();
    const roomCode = generateRoomCode();
    lobbyStatus.textContent = '방을 생성하는 중...';

    peer = new Peer(roomCode);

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

    peer = new Peer();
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
                alert('방 정원(플레이어 2명 + 관전자 4명)이 가득 찼습니다.');
                location.reload();
            }
        });

        hostConn.on('close', () => {
            alert('방장과의 연결이 종료되었습니다.');
            location.reload();
        });
    });

    peer.on('error', () => {
        lobbyStatus.textContent = '방을 찾을 수 없습니다. 코드를 다시 확인해주세요.';
    });
});

function enterGameScreen(roomId) {
    lobbyScreen.classList.add('hidden');
    gameScreen.classList.remove('hidden');
    document.getElementById('display-room-id').textContent = roomId;
}

// 방 코드 복사
document.getElementById('btn-copy-code').addEventListener('click', () => {
    const code = document.getElementById('display-room-id').textContent;
    navigator.clipboard.writeText(code);
    alert(`방 코드 [${code}]가 복사되었습니다!`);
});

// [호스트 전용] 클라이언트 메시지 처리
function handleHostReceiveData(conn, data) {
    const senderId = conn.peer;

    if (data.type === 'JOIN') {
        // 인원 제한 체크 (P1 + P2 + 관전자 최대 4명 = 총 6명)
        const currentCount = (gameState.p1 ? 1 : 0) + (gameState.p2 ? 1 : 0) + gameState.spectators.length;
        if (currentCount >= 6) {
            conn.send({ type: 'ROOM_FULL' });
            setTimeout(() => conn.close(), 300);
            return;
        }

        connections[senderId] = { conn, nickname: data.nickname };

        if (!gameState.p2) {
            gameState.p2 = { id: senderId, name: data.nickname, hand: [], stood: false, wins: 0 };
            gameState.message = `${data.nickname}님이 도전자로 입장했습니다! 방장이 게임을 시작할 수 있습니다.`;
        } else {
            gameState.spectators.push({ id: senderId, name: data.nickname });
            gameState.message = `${data.nickname}님이 관전자로 입장했습니다.`;
        }
        broadcastState();
    }

    if (data.type === 'ACTION') {
        // 현재 턴인 플레이어의 액션인지 검증
        const activePlayer = gameState.turn === 'p1' ? gameState.p1 : gameState.p2;
        if (!activePlayer || activePlayer.id !== senderId || gameState.gameOver) return;

        if (data.action === 'HIT') processHit(gameState.turn);
        if (data.action === 'STAND') processStand(gameState.turn);
    }
}

// [호스트 전용] 유저 퇴장 처리
function handleParticipantLeave(peerId) {
    delete connections[peerId];

    if (gameState.p2 && gameState.p2.id === peerId) {
        gameState.p2 = null;
        gameState.gameOver = true;
        // 관전자가 있으면 첫 번째 관전자를 자동으로 Player 2로 승격
        if (gameState.spectators.length > 0) {
            const nextPlayer = gameState.spectators.shift();
            gameState.p2 = { id: nextPlayer.id, name: nextPlayer.name, hand: [], stood: false, wins: 0 };
            gameState.message = `상대가 퇴장하여 관전자 [${nextPlayer.name}]님이 도전자가 되었습니다!`;
        } else {
            gameState.message = '상대방이 퇴장했습니다. 새로운 도전자를 기다립니다...';
        }
    } else {
        gameState.spectators = gameState.spectators.filter(s => s.id !== peerId);
    }
    broadcastState();
}

// [호스트 전용] 전체 상태 전파
function broadcastState() {
    renderState();
    Object.values(connections).forEach(({ conn }) => {
        if (conn.open) {
            conn.send({ type: 'STATE_UPDATE', state: gameState });
        }
    });
}

// 덱 생성 및 점수 계산
function createDeck() {
    const newDeck = [];
    for (let suit of SUITS) {
        for (let value of VALUES) {
            newDeck.push({ suit: suit.symbol, color: suit.color, value });
        }
    }
    for (let i = newDeck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [newDeck[i], newDeck[j]] = [newDeck[j], newDeck[i]];
    }
    return newDeck;
}

function calculateScore(hand) {
    let score = 0;
    let aceCount = 0;
    for (let card of hand) {
        if (card.value === 'A') { aceCount++; score += 11; }
        else if (['K', 'Q', 'J'].includes(card.value)) { score += 10; }
        else { score += parseInt(card.value, 10); }
    }
    while (score > 21 && aceCount > 0) {
        score -= 10;
        aceCount--;
    }
    return score;
}

// [호스트 전용] 새 게임 시작
btnStart.addEventListener('click', () => {
    if (!isHost || !gameState.p2) return;

    deck = createDeck();
    gameState.p1.hand = [deck.pop()];
    gameState.p1.stood = false;

    gameState.p2.hand = [deck.pop()];
    gameState.p2.stood = false;

    gameState.gameOver = false;
    gameState.turn = 'p1'; // 방장부터 시작
    gameState.message = `게임 시작! [${gameState.p1.name}]님의 차례입니다.`;

    broadcastState();
});

// [호스트 전용] 관전자와 Player 2 교대
btnSwap.addEventListener('click', () => {
    if (!isHost || !gameState.gameOver || gameState.spectators.length === 0) return;

    const nextChallenger = gameState.spectators.shift();
    if (gameState.p2) {
        gameState.spectators.push({ id: gameState.p2.id, name: gameState.p2.name });
    }
    gameState.p2 = { id: nextChallenger.id, name: nextChallenger.name, hand: [], stood: false, wins: 0 };
    gameState.message = `선수 교대! [${nextChallenger.name}]님이 새로운 도전자로 출전합니다.`;
    broadcastState();
});

// HIT / STAND 버튼 클릭
btnHit.addEventListener('click', () => {
    if (isHost) {
        if (gameState.turn === 'p1' && !gameState.gameOver) processHit('p1');
    } else {
        hostConn.send({ type: 'ACTION', action: 'HIT' });
    }
});

btnStand.addEventListener('click', () => {
    if (isHost) {
        if (gameState.turn === 'p1' && !gameState.gameOver) processStand('p1');
    } else {
        hostConn.send({ type: 'ACTION', action: 'STAND' });
    }
});

// [호스트 전용] HIT 로직 (1장 뽑고 턴 교대)
function processHit(playerKey) {
    const player = gameState[playerKey];
    const opponentKey = playerKey === 'p1' ? 'p2' : 'p1';
    const opponent = gameState[opponentKey];

    player.hand.push(deck.pop());
    const score = calculateScore(player.hand);

    // 21 초과 즉시 패배
    if (score > 21) {
        gameState.gameOver = true;
        opponent.wins++;
        gameState.message = `💥 [${player.name}] 21 초과 (BUST)! [${opponent.name}] 승리!`;
        broadcastState();
        return;
    }

    // 21 달성 시 자동 STAND
    if (score === 21) {
        player.stood = true;
    }

    advanceTurn(playerKey);
}

// [호스트 전용] STAND 로직
function processStand(playerKey) {
    gameState[playerKey].stood = true;
    advanceTurn(playerKey);
}

// [호스트 전용] 다음 턴 결정 및 승패 판정
function advanceTurn(currentKey) {
    const p1 = gameState.p1;
    const p2 = gameState.p2;

    // 둘 다 STAND 했으면 승패 판정
    if (p1.stood && p2.stood) {
        const s1 = calculateScore(p1.hand);
        const s2 = calculateScore(p2.hand);
        gameState.gameOver = true;

        if (s1 > s2) {
            p1.wins++;
            gameState.message = `🏆 [${p1.name}] 승리! (${s1} vs ${s2})`;
        } else if (s2 > s1) {
            p2.wins++;
            gameState.message = `🏆 [${p2.name}] 승리! (${s2} vs ${s1})`;
        } else {
            gameState.message = `🤝 무승부! (${s1} vs ${s2})`;
        }
        broadcastState();
        return;
    }

    // 번갈아 가며 턴 넘기기 (상대가 이미 STAND 했으면 내 턴 유지)
    const nextKey = currentKey === 'p1' ? 'p2' : 'p1';
    if (!gameState[nextKey].stood) {
        gameState.turn = nextKey;
    } else {
        gameState.turn = currentKey;
    }

    const activePlayer = gameState[gameState.turn];
    gameState.message = `[${activePlayer.name}]님의 차례입니다. (HIT 또는 STAND)`;
    broadcastState();
}

// 화면 렌더링 (모든 유저 공통)
function renderCard(card, container) {
    const cardEl = document.createElement('div');
    cardEl.className = `card ${card.color}`;
    cardEl.innerHTML = `
        <div class="card-top">${card.value}<br>${card.suit}</div>
        <div class="card-center">${card.suit}</div>
        <div class="card-bottom">${card.value}<br>${card.suit}</div>
    `;
    container.appendChild(cardEl);
}

function renderState() {
    // 내 역할 표시
    let myRoleText = '👀 관전 모드';
    if (gameState.p1 && gameState.p1.id === myPeerId) myRoleText = '🎮 플레이어 1 (방장)';
    else if (gameState.p2 && gameState.p2.id === myPeerId) myRoleText = '🎮 플레이어 2 (도전자)';
    document.getElementById('my-role-badge').textContent = myRoleText;

    // 관전자 목록 업데이트
    document.getElementById('spectator-count').textContent = gameState.spectators.length;
    const specListEl = document.getElementById('spectator-list');
    if (gameState.spectators.length === 0) {
        specListEl.textContent = '없음';
    } else {
        specListEl.innerHTML = gameState.spectators
            .map(s => `<span class="spec-chip">${s.name}</span>`)
            .join('');
    }

    // Player 1 (하단) 렌더링
    if (gameState.p1) {
        document.getElementById('p1-name').textContent = `${gameState.p1.name} (${gameState.p1.wins}승)`;
        document.getElementById('p1-score').textContent = calculateScore(gameState.p1.hand);
        document.getElementById('p1-status').textContent = gameState.p1.stood ? 'STAND' : (gameState.turn === 'p1' && !gameState.gameOver ? 'TURN' : '');
        const p1Cards = document.getElementById('p1-cards');
        p1Cards.innerHTML = '';
        gameState.p1.hand.forEach(c => renderCard(c, p1Cards));
    }

    // Player 2 (상단) 렌더링
    const p2Cards = document.getElementById('p2-cards');
    p2Cards.innerHTML = '';
    if (gameState.p2) {
        document.getElementById('p2-name').textContent = `${gameState.p2.name} (${gameState.p2.wins}승)`;
        document.getElementById('p2-score').textContent = calculateScore(gameState.p2.hand);
        document.getElementById('p2-status').textContent = gameState.p2.stood ? 'STAND' : (gameState.turn === 'p2' && !gameState.gameOver ? 'TURN' : '');
        gameState.p2.hand.forEach(c => renderCard(c, p2Cards));
    } else {
        document.getElementById('p2-name').textContent = '도전자 대기 중...';
        document.getElementById('p2-score').textContent = '0';
        document.getElementById('p2-status').textContent = '';
    }

    // 중앙 메시지
    document.getElementById('message-box').textContent = gameState.message;

    // 버튼 활성화 제어
    const isMyTurn = !gameState.gameOver && (
        (gameState.turn === 'p1' && gameState.p1?.id === myPeerId) ||
        (gameState.turn === 'p2' && gameState.p2?.id === myPeerId)
    );

    btnHit.disabled = !isMyTurn;
    btnStand.disabled = !isMyTurn;

    // 방장 전용 버튼 (새 게임 시작 & 관전자 교대)
    if (isHost) {
        btnStart.classList.remove('hidden');
        btnStart.disabled = !gameState.gameOver || !gameState.p2;

        if (gameState.spectators.length > 0 && gameState.gameOver) {
            btnSwap.classList.remove('hidden');
        } else {
            btnSwap.classList.add('hidden');
        }
    }
}