
/* ==========================================
   JOGO DA VELHA MULTIPLAYER
   Firebase Realtime Database
   ========================================== */

const $ = (id) => document.getElementById(id);

let db = null;
let auth = null;
let currentUser = null;
let currentRoomCode = null;
let currentRoomRef = null;
let currentRoom = null;
let roomListener = null;
let timerInterval = null;
let nextRoundTimeout = null;
let lastProcessedRound = null;
let changingRound = false;

const WIN_POINTS = 3;
const DRAW_POINTS = 1;

/* ==========================================
   INICIALIZAÇÃO
   ========================================== */

function showScreen(id) {
  document.querySelectorAll(".wrap > section").forEach(section => {
    section.classList.add("hidden");
  });

  $(id)?.classList.remove("hidden");
}

function showError(id, message) {
  if ($(id)) $(id).textContent = message;
}

function toast(message) {
  const element = $("toast");
  if (!element) return;

  element.textContent = message;
  element.classList.add("show");

  setTimeout(() => element.classList.remove("show"), 2500);
}

function setConnection(connected) {
  const element = $("connection");
  if (!element) return;

  element.textContent = connected ? "Conectado" : "Desconectado";
  element.classList.toggle("good", connected);
}

function randomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";

  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }

  return code;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
}

async function initialize() {
  try {
    if (typeof firebase === "undefined") {
      throw new Error("Bibliotecas do Firebase não foram carregadas.");
    }

    if (typeof firebaseReady === "undefined" || !firebaseReady) {
      throw new Error("Preencha as configurações do firebase-config.js.");
    }

    auth = firebase.auth();
    db = firebase.database();

    await auth.signInAnonymously();

    currentUser = auth.currentUser;

    setConnection(true);

    db.ref(".info/connected").on("value", snapshot => {
      setConnection(snapshot.val() === true);
    });

  } catch (error) {
    console.error(error);
    setConnection(false);
    toast("Erro ao conectar ao Firebase.");
  }
}

/* ==========================================
   NAVEGAÇÃO
   ========================================== */

$("goTeacher")?.addEventListener("click", () => {
  showScreen("teacherSetup");
});

$("goStudent")?.addEventListener("click", () => {
  showScreen("studentSetup");
});

document.querySelectorAll(".back").forEach(button => {
  button.addEventListener("click", () => {
    showScreen("home");
  });
});

/* ==========================================
   CRIAR SALA
   ========================================== */

$("createRoom")?.addEventListener("click", createRoom);

async function createRoom() {
  if (!currentUser) {
    toast("Aguarde a conexão com o Firebase.");
    return;
  }

  const duration = Number($("duration").value);

  if (!Number.isInteger(duration) || duration < 1 || duration > 180) {
    showError("teacherError", "Informe um tempo entre 1 e 180 minutos.");
    return;
  }

  showError("teacherError", "");

  try {
    let code = randomCode();
    let roomRef = db.ref("rooms/" + code);

    let snapshot = await roomRef.get();

    while (snapshot.exists()) {
      code = randomCode();
      roomRef = db.ref("rooms/" + code);
      snapshot = await roomRef.get();
    }

    const roomData = {
      owner: currentUser.uid,
      status: "waiting",
      duration: duration,
      remainingSeconds: duration * 60,
      round: 0,
      createdAt: Date.now(),
      players: {},
      matches: {}
    };

    await roomRef.set(roomData);

    currentRoomCode = code;
    currentRoomRef = roomRef;

    listenRoom();

    showScreen("teacherRoom");

    toast("Sala criada com sucesso!");

  } catch (error) {
    console.error(error);
    showError("teacherError", "Não foi possível criar a sala.");
  }
}

/* ==========================================
   ENTRAR NA SALA
   ========================================== */

$("joinRoom")?.addEventListener("click", joinRoom);

async function joinRoom() {
  if (!currentUser) {
    toast("Aguarde a conexão com o Firebase.");
    return;
  }

  const code = $("roomCode").value.trim().toUpperCase();
  const name = $("studentName").value.trim();

  if (code.length !== 5) {
    showError("studentError", "Digite o código de 5 caracteres.");
    return;
  }

  if (name.length < 2 || name.length > 20) {
    showError("studentError", "Digite um apelido de 2 a 20 caracteres.");
    return;
  }

  showError("studentError", "");

  try {
    const roomRef = db.ref("rooms/" + code);
    const snapshot = await roomRef.get();

    if (!snapshot.exists()) {
      showError("studentError", "Sala não encontrada.");
      return;
    }

    const room = snapshot.val();

    if (room.status !== "waiting") {
      showError("studentError", "Essa sala já começou ou foi encerrada.");
      return;
    }

    const players = room.players || {};

    const duplicateName = Object.entries(players).some(([uid, player]) =>
      uid !== currentUser.uid &&
      player.name.toLowerCase() === name.toLowerCase()
    );

    if (duplicateName) {
      showError("studentError", "Esse apelido já está sendo utilizado.");
      return;
    }

    await roomRef.child("players/" + currentUser.uid).set({
      name: name,
      score: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      joinedAt: Date.now()
    });

    currentRoomCode = code;
    currentRoomRef = roomRef;

    listenRoom();

    showScreen("studentRoom");

    toast("Você entrou na sala!");

  } catch (error) {
    console.error(error);
    showError("studentError", "Erro ao entrar na sala.");
  }
}

/* ==========================================
   OUVIR ALTERAÇÕES DA SALA
   ========================================== */

function listenRoom() {
  if (roomListener && currentRoomRef) {
    currentRoomRef.off("value", roomListener);
  }

  roomListener = snapshot => {
    if (!snapshot.exists()) {
      toast("A sala não está mais disponível.");
      showScreen("home");
      return;
    }

    currentRoom = snapshot.val();

    if (currentUser.uid === currentRoom.owner) {
      renderTeacher();
    } else {
      renderStudent();
    }
  };

  currentRoomRef.on("value", roomListener);
}

/* ==========================================
   PROFESSOR: ATUALIZAR TELA
   ========================================== */

function renderTeacher() {
  const room = currentRoom;
  const players = room.players || {};
  const playerList = Object.entries(players);

  $("teacherCode").textContent = currentRoomCode;
  $("playerCount").textContent = playerList.length;
  $("roundCount").textContent = room.round || 0;
  $("teacherTimer").textContent = formatTime(room.remainingSeconds || 0);

  $("waitingText").textContent =
    room.status === "waiting"
      ? "Compartilhe o código com os alunos."
      : room.status === "playing"
        ? "As partidas estão acontecendo."
        : "Atividade encerrada.";

  $("roomStatus").textContent =
    room.status === "waiting" ? "Aguardando" :
    room.status === "playing" ? "Em andamento" :
    "Encerrada";

  $("waitingActions").classList.toggle("hidden", room.status !== "waiting");
  $("playingActions").classList.toggle("hidden", room.status !== "playing");

  $("waitingPlayers").innerHTML = playerList.length
    ? playerList.map(([, player]) =>
        `<span class="chip">${escapeHTML(player.name)}</span>`
      ).join("")
    : "<p>Nenhum aluno entrou ainda.</p>";

  renderLeaderboard(players);
  renderTeacherMatches(room.matches || {});

  if (room.status === "playing") {
    startTeacherTimer();
    checkRoundFinished();
  } else {
    stopTeacherTimer();
  }

  if (room.status === "ended") {
    stopTeacherTimer();
  }
}

function renderLeaderboard(players) {
  const ranking = Object.values(players).sort((a, b) =>
    (b.score || 0) - (a.score || 0)
  );

  $("leaderboard").innerHTML = ranking.map((player, index) => `
    <div class="leader">
      <span>${index + 1}º</span>
      <div>
        <b>${escapeHTML(player.name)}</b>
        <small>
          ${player.wins || 0} vitórias ·
          ${player.draws || 0} empates ·
          ${player.losses || 0} derrotas
        </small>
      </div>
      <strong>${player.score || 0} pts</strong>
    </div>
  `).join("") || "<p>A classificação aparecerá aqui.</p>";
}

function renderTeacherMatches(matches) {
  const entries = Object.values(matches);

  $("teacherMatches").innerHTML = entries.map(match => {
    const x = currentRoom.players?.[match.x]?.name || "Jogador X";
    const o = match.o
      ? currentRoom.players?.[match.o]?.name || "Jogador O"
      : "Folga";

    const status = match.status === "active"
      ? "Em andamento"
      : match.status === "draw"
        ? "Empate"
        : match.status === "win"
          ? "Finalizada"
          : "Aguardando";

    return `
      <div class="match">
        <div>
          <b>${escapeHTML(x)} × ${escapeHTML(o)}</b>
          <small>${status}</small>
        </div>
        <span class="pill">${match.status === "active" ? "●" : "✓"}</span>
      </div>
    `;
  }).join("") || "<p>Os confrontos aparecerão aqui.</p>";
}

/* ==========================================
   COPIAR CÓDIGO DA SALA
   ========================================== */

$("copyCode")?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(currentRoomCode);
    toast("Código copiado!");
  } catch {
    toast("Código da sala: " + currentRoomCode);
  }
});

/* ==========================================
   SORTEAR CONFRONTOS
   ========================================== */

function shuffle(array) {
  const result = [...array];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

function createMatches(players) {
  const shuffled = shuffle(Object.keys(players));
  const matches = {};

  let index = 0;

  while (index < shuffled.length) {
    const x = shuffled[index];
    const o = shuffled[index + 1] || null;

    const matchId = "match_" + index;

    matches[matchId] = {
      x: x,
      o: o,
      board: ["", "", "", "", "", "", "", "", ""],
      turn: "X",
      status: o ? "active" : "bye",
      winner: null
    };

    if (!o) {
      players[x].score = (players[x].score || 0) + DRAW_POINTS;
      players[x].draws = (players[x].draws || 0) + 1;
    }

    index += 2;
  }

  return matches;
}

/* ==========================================
   PROFESSOR: INICIAR JOGO
   ========================================== */

$("startGame")?.addEventListener("click", startGame);

async function startGame() {
  if (!currentRoomRef || !currentRoom) return;

  const result = await currentRoomRef.transaction(room => {
    if (!room || room.owner !== currentUser.uid) return;
    if (room.status !== "waiting") return;

    const players = room.players || {};

    if (Object.keys(players).length < 2) return;

    room.round = 1;
    room.status = "playing";
    room.remainingSeconds = room.duration * 60;
    room.matches = createMatches(players);

    return room;
  });

  if (!result.committed) {
    toast("É necessário ter pelo menos dois alunos.");
    return;
  }

  lastProcessedRound = null;
  toast("Primeira rodada iniciada!");
}

/* ==========================================
   CRONÔMETRO DO PROFESSOR
   ========================================== */

function startTeacherTimer() {
  if (timerInterval) return;

  timerInterval = setInterval(async () => {
    if (!currentRoomRef) return;

    try {
      await currentRoomRef.transaction(room => {
        if (!room || room.owner !== currentUser.uid) return;
        if (room.status !== "playing") return;

        room.remainingSeconds = Math.max(
          0,
          (room.remainingSeconds || 0) - 1
        );

        if (room.remainingSeconds === 0) {
          finishActiveMatches(room);
        }

        return room;
      });
    } catch (error) {
      console.error("Erro no cronômetro:", error);
    }
  }, 1000);
}

function stopTeacherTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

/* ==========================================
   FINALIZAR PARTIDAS ATIVAS
   ========================================== */

function finishActiveMatches(room) {
  Object.values(room.matches || {}).forEach(match => {
    if (match.status !== "active") return;

    match.status = "draw";
    match.winner = null;

    const playerX = room.players[match.x];
    const playerO = room.players[match.o];

    if (playerX) {
      playerX.score = (playerX.score || 0) + DRAW_POINTS;
      playerX.draws = (playerX.draws || 0) + 1;
    }

    if (playerO) {
      playerO.score = (playerO.score || 0) + DRAW_POINTS;
      playerO.draws = (playerO.draws || 0) + 1;
    }
  });
}

/* ==========================================
   PROFESSOR: ADICIONAR TEMPO
   ========================================== */

$("addTime")?.addEventListener("click", async () => {
  const minutes = Number($("extraMinutes").value);

  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) {
    toast("Digite de 1 a 60 minutos.");
    return;
  }

  await currentRoomRef.transaction(room => {
    if (!room || room.owner !== currentUser.uid) return;
    if (room.status !== "playing") return;

    room.remainingSeconds =
      (room.remainingSeconds || 0) + minutes * 60;

    return room;
  });

  $("extraMinutes").value = "";
  toast("Tempo adicionado!");
});

/* ==========================================
   PROFESSOR: VERIFICAR FIM DA RODADA
   ========================================== */

function checkRoundFinished() {
  if (!currentRoom || currentRoom.status !== "playing") return;

  const matches = Object.values(currentRoom.matches || {});

  if (!matches.length) return;

  const finished = matches.every(match =>
    ["win", "draw", "bye"].includes(match.status)
  );

  if (!finished) return;

  const round = currentRoom.round;

  if (lastProcessedRound === round) return;

  lastProcessedRound = round;

  if (nextRoundTimeout) clearTimeout(nextRoundTimeout);

  nextRoundTimeout = setTimeout(() => {
    nextRound();
  }, 4000);
}

async function nextRound() {
  if (changingRound || !currentRoomRef) return;

  changingRound = true;

  try {
    const result = await currentRoomRef.transaction(room => {
      if (!room || room.owner !== currentUser.uid) return;
      if (room.status !== "playing") return;

      const matches = Object.values(room.matches || {});

      const finished = matches.length > 0 && matches.every(match =>
        ["win", "draw", "bye"].includes(match.status)
      );

      if (!finished) return;

      room.round = (room.round || 0) + 1;
      room.remainingSeconds = room.duration * 60;
      room.matches = createMatches(room.players || {});

      return room;
    });

    if (result.committed) {
      toast("Nova rodada sorteada!");
    }

  } catch (error) {
    console.error(error);
  } finally {
    changingRound = false;
  }
}

/* ==========================================
   PROFESSOR: ENCERRAR ATIVIDADE
   ========================================== */

$("endGame")?.addEventListener("click", async () => {
  const confirmed = confirm("Deseja realmente encerrar a atividade?");

  if (!confirmed) return;

  stopTeacherTimer();

  if (nextRoundTimeout) clearTimeout(nextRoundTimeout);

  await currentRoomRef.transaction(room => {
    if (!room || room.owner !== currentUser.uid) return;

    room.status = "ended";
    room.remainingSeconds = 0;

    return room;
  });

  toast("Atividade encerrada.");
});

/* ==========================================
   ALUNO: ATUALIZAR TELA
   ========================================== */

function renderStudent() {
  const room = currentRoom;
  const player = room.players?.[currentUser.uid];

  if (!player) {
    showScreen("home");
    return;
  }

  $("myName").textContent = player.name;
  $("studentRoomCode").textContent = currentRoomCode;
  $("studentTimer").textContent = formatTime(room.remainingSeconds || 0);
  $("myScore").textContent = (player.score || 0) + " pontos";

  renderStudentRanking(room.players || {});

  if (room.status === "waiting") {
    $("gameTitle").textContent = "Aguardando o professor";
    $("gameSubtitle").textContent = "Você já está na sala!";
    $("myGame").classList.add("hidden");
    $("byeMessage").classList.remove("hidden");
    $("byeMessage").textContent = "Aguarde o início da atividade.";
    $("endedMessage").classList.add("hidden");
    return;
  }

  if (room.status === "ended") {
    $("gameTitle").textContent = "Atividade encerrada!";
    $("gameSubtitle").textContent = "Confira sua pontuação.";
    $("myGame").classList.add("hidden");
    $("byeMessage").classList.add("hidden");
    $("endedMessage").classList.remove("hidden");
    return;
  }

  $("endedMessage").classList.add("hidden");

  const matchEntry = Object.entries(room.matches || {}).find(([, match]) =>
    match.x === currentUser.uid || match.o === currentUser.uid
  );

  if (!matchEntry) return;

  const [matchId, match] = matchEntry;

  if (match.status === "bye") {
    $("gameTitle").textContent = "Você ganhou uma folga!";
    $("gameSubtitle").textContent = "Aguarde a próxima rodada.";
    $("myGame").classList.add("hidden");
    $("byeMessage").classList.remove("hidden");
    $("byeMessage").textContent = "Nesta rodada você não tem adversário e recebeu 1 ponto.";
    return;
  }

  $("myGame").classList.remove("hidden");
  $("byeMessage").classList.add("hidden");

  const isX = match.x === currentUser.uid;
  const opponentId = isX ? match.o : match.x;
  const opponent = room.players?.[opponentId];

  $("gameTitle").textContent = "Rodada " + room.round;
  $("gameSubtitle").textContent = "Jogue com atenção e boa sorte!";

  $("opponentX").textContent = isX ? player.name : opponent?.name || "Adversário";
  $("opponentO").textContent = isX ? opponent?.name || "Adversário" : player.name;

  const isMyTurn = match.turn === (isX ? "X" : "O");

  $("turnPill").textContent =
    match.status !== "active" ? "Partida finalizada" :
    isMyTurn ? "Sua vez" : "Vez do adversário";

  document.querySelectorAll("[data-cell]").forEach(button => {
    const index = Number(button.dataset.cell);
    const value = match.board[index] || "";

    button.textContent = value;
    button.classList.toggle("is-o", value === "O");

    button.disabled =
      match.status !== "active" ||
      !isMyTurn ||
      value !== "";

    button.onclick = () => playMove(matchId, index);
  });

  const feedback = $("gameFeedback");

  if (match.status === "active") {
    feedback.textContent = isMyTurn
      ? "Escolha uma casa no tabuleiro."
      : "Aguardando a jogada do adversário...";
  } else if (match.status === "draw") {
    feedback.textContent = "Empate! Cada jogador ganhou 1 ponto.";
  } else if (match.status === "win") {
    feedback.textContent = match.winner === currentUser.uid
      ? "Você venceu! Ganhou 3 pontos!"
      : "Seu adversário venceu esta partida.";
  }
}

function renderStudentRanking(players) {
  const ranking = Object.values(players).sort((a, b) =>
    (b.score || 0) - (a.score || 0)
  );

  $("studentRanking").innerHTML = ranking.map((player, index) => `
    <div class="leader">
      <span>${index + 1}º</span>
      <div>
        <b>${escapeHTML(player.name)}</b>
      </div>
      <strong>${player.score || 0} pts</strong>
    </div>
  `).join("");
}

/* ==========================================
   ALUNO: REALIZAR JOGADA
   ========================================== */

function checkWinner(board) {
  const lines = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6]
  ];

  for (const [a, b, c] of lines) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a];
    }
  }

  return null;
}

async function playMove(matchId, cellIndex) {
  if (!currentRoomRef) return;

  try {
    const result = await currentRoomRef.transaction(room => {
      if (!room || room.status !== "playing") return;

      const match = room.matches?.[matchId];

      if (!match || match.status !== "active") return;

      const isX = match.x === currentUser.uid;
      const isO = match.o === currentUser.uid;

      if (!isX && !isO) return;

      const mySymbol = isX ? "X" : "O";

      if (match.turn !== mySymbol) return;
      if (match.board[cellIndex] !== "") return;

      match.board[cellIndex] = mySymbol;

      const winner = checkWinner(match.board);

      if (winner) {
        match.status = "win";

        const winnerId = winner === "X" ? match.x : match.o;
        const loserId = winner === "X" ? match.o : match.x;

        match.winner = winnerId;

        room.players[winnerId].score =
          (room.players[winnerId].score || 0) + WIN_POINTS;

        room.players[winnerId].wins =
          (room.players[winnerId].wins || 0) + 1;

        room.players[loserId].losses =
          (room.players[loserId].losses || 0) + 1;

      } else if (match.board.every(cell => cell !== "")) {
        match.status = "draw";

        const playerX = room.players[match.x];
        const playerO = room.players[match.o];

        playerX.score = (playerX.score || 0) + DRAW_POINTS;
        playerO.score = (playerO.score || 0) + DRAW_POINTS;

        playerX.draws = (playerX.draws || 0) + 1;
        playerO.draws = (playerO.draws || 0) + 1;

      } else {
        match.turn = mySymbol === "X" ? "O" : "X";
      }

      return room;
    });

    if (!result.committed) {
      toast("Não foi possível realizar essa jogada.");
    }

  } catch (error) {
    console.error(error);
    toast("Erro ao realizar jogada.");
  }
}

/* ==========================================
   INICIAR A APLICAÇÃO
   ========================================== */

initialize();
