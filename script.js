const SUITS = [
    { symbol: '♠', color: 'black' },
    { symbol: '♥', color: 'red' },
    { symbol: '♦', color: 'red' },
    { symbol: '♣', color: 'black' }
];
const VALUES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

let deck = [];
let playerHand = [];
let dealerHand = [];

let playerStood = false;
let dealerStood = false;
let gameOver = true;

let stats = { win: 0, lose: 0, draw: 0 };

// DOM 요소
const dealerCardsEl = document.getElementById('dealer-cards');
const playerCardsEl = document.getElementById('player-cards');
const dealerScoreEl = document.getElementById('dealer-score');
const playerScoreEl = document.getElementById('player-score');
const dealerStatusEl = document.getElementById('dealer-status');
const playerStatusEl = document.getElementById('player-status');
const messageBoxEl = document.getElementById('message-box');

const btnHit = document.getElementById('btn-hit');
const btnStand = document.getElementById('btn-stand');
const btnStart = document.getElementById('btn-start');

// 덱 생성 및 셔플 (Fisher-Yates)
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

// 점수 계산 (A는 11 또는 1로 유리하게 자동 계산)
function calculateScore(hand) {
    let score = 0;
    let aceCount = 0;

    for (let card of hand) {
        if (card.value === 'A') {
            aceCount++;
            score += 11;
        } else if (['K', 'Q', 'J'].includes(card.value)) {
            score += 10;
        } else {
            score += parseInt(card.value, 10);
        }
    }

    while (score > 21 && aceCount > 0) {
        score -= 10;
        aceCount--;
    }
    return score;
}

// 카드 DOM 렌더링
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

function updateUI() {
    dealerCardsEl.innerHTML = '';
    playerCardsEl.innerHTML = '';

    dealerHand.forEach(card => renderCard(card, dealerCardsEl));
    playerHand.forEach(card => renderCard(card, playerCardsEl));

    dealerScoreEl.textContent = calculateScore(dealerHand);
    playerScoreEl.textContent = calculateScore(playerHand);

    dealerStatusEl.textContent = dealerStood ? 'STAND' : '';
    playerStatusEl.textContent = playerStood ? 'STAND' : '';
}

function setControls(isPlayerTurn) {
    btnHit.disabled = !isPlayerTurn || gameOver;
    btnStand.disabled = !isPlayerTurn || gameOver;
    btnStart.disabled = !gameOver;
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// 새 게임 시작 (유저 1장 -> 딜러 1장 번갈아 배분)
async function startGame() {
    deck = createDeck();
    playerHand = [];
    dealerHand = [];
    playerStood = false;
    dealerStood = false;
    gameOver = false;

    updateUI();
    setControls(false);
    messageBoxEl.textContent = '카드를 한 장씩 나눕니다...';

    await delay(300);
    playerHand.push(deck.pop());
    updateUI();

    await delay(400);
    dealerHand.push(deck.pop());
    updateUI();

    await delay(300);
    messageBoxEl.textContent = '당신의 차례입니다. 카드를 받거나(HIT) 멈추세요(STAND).';
    setControls(true);
}

// 플레이어 HIT
async function handleHit() {
    if (gameOver || playerStood) return;
    setControls(false);

    playerHand.push(deck.pop());
    updateUI();

    const pScore = calculateScore(playerHand);
    if (pScore > 21) {
        endGame('💥 21을 초과했습니다! (PLAYER BUST) 딜러 승리!', 'lose');
        return;
    }

    if (pScore === 21) {
        playerStood = true;
        updateUI();
        messageBoxEl.textContent = '21 달성! 자동으로 STAND 합니다.';
        await delay(700);
    }

    // 딜러 턴으로 넘김
    await dealerTurn();
}

// 플레이어 STAND
async function handleStand() {
    if (gameOver || playerStood) return;
    setControls(false);
    playerStood = true;
    updateUI();

    await dealerTurn();
}

// 딜러가 카드를 더 뽑을지 결정하는 AI (무리수 포함)
function shouldDealerHit(dealerScore, playerScore) {
    if (dealerScore >= 21) return false;
    if (dealerScore <= 15) return true; // 15 이하는 무조건 뽑음

    // 플레이어가 이미 STAND 했는데 딜러 점수가 플레이어보다 낮다면, 이기기 위해 20이어도 무리해서 뽑음!
    if (playerStood && dealerScore < playerScore) {
        return true;
    }

    // 플레이어가 아직 진행 중일 때 딜러의 배짱(무리수) 확률
    if (dealerScore === 16) return Math.random() < 0.75; // 75% 확률로 무리
    if (dealerScore === 17) return Math.random() < 0.45; // 45% 확률로 무리
    if (dealerScore === 18) return Math.random() < 0.25; // 25% 확률로 무리
    if (dealerScore === 19) return Math.random() < 0.10; // 10% 확률로 21 노리고 무리

    return false;
}

// 딜러 턴 실행
async function dealerTurn() {
    if (gameOver) return;

    // 플레이어가 이미 STAND한 상태라면 딜러가 결판날 때까지 계속 턴을 진행
    do {
        if (dealerStood) break;

        const dScore = calculateScore(dealerHand);
        const pScore = calculateScore(playerHand);

        messageBoxEl.textContent = '딜러가 고민 중입니다...';
        await delay(750);

        if (shouldDealerHit(dScore, pScore)) {
            dealerHand.push(deck.pop());
            updateUI();

            const newDScore = calculateScore(dealerHand);
            if (newDScore > 21) {
                endGame('🎉 딜러가 무리하다 21을 넘겼습니다! (DEALER BUST) 플레이어 승리!', 'win');
                return;
            }
            messageBoxEl.textContent = '딜러가 카드를 한 장 받았습니다.';
            await delay(500);
        } else {
            dealerStood = true;
            updateUI();
            messageBoxEl.textContent = '딜러가 멈췄습니다 (STAND).';
            await delay(600);
        }

        // 둘 다 STAND 했으면 승패 판정
        if (playerStood && dealerStood) {
            judgeWinner();
            return;
        }

    } while (playerStood && !gameOver);

    // 플레이어가 아직 STAND 하지 않았다면 다시 플레이어 턴
    if (!gameOver && !playerStood) {
        messageBoxEl.textContent = '당신의 차례입니다. HIT 또는 STAND를 선택하세요.';
        setControls(true);
    }
}

// 최종 점수 비교
function judgeWinner() {
    const pScore = calculateScore(playerHand);
    const dScore = calculateScore(dealerHand);

    if (pScore > dScore) {
        endGame(`🏆 승리! (${pScore} vs ${dScore})`, 'win');
    } else if (pScore < dScore) {
        endGame(`💀 패배! (${pScore} vs ${dScore})`, 'lose');
    } else {
        endGame(`🤝 무승부! (${pScore} vs ${dScore})`, 'draw');
    }
}

function endGame(msg, result) {
    gameOver = true;
    messageBoxEl.textContent = msg;
    stats[result]++;

    document.getElementById('win-count').textContent = stats.win;
    document.getElementById('lose-count').textContent = stats.lose;
    document.getElementById('draw-count').textContent = stats.draw;

    setControls(false);
}

// 이벤트 리스너 연결
btnStart.addEventListener('click', startGame);
btnHit.addEventListener('click', handleHit);
btnStand.addEventListener('click', handleStand);