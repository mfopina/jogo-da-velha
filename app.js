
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

// Controle de presença
let presenceRef = null;
let presenceListener = null;
let studentConnectionListener = null;
let presenceRoomPath = null;

const disconnectTimers = {};
const DISCONNECT_GRACE_MS = 20000;

let TIMER_TAB_ID;

try {
  TIMER_TAB_ID = sessionStorage.getItem("jogoVelhaTabId");

  if (!TIMER_TAB_ID) {
    TIMER_TAB_ID =
      "tab_" + Math.random().toString(36).substring(2, 12);

    sessionStorage.setItem("jogoVelhaTabId", TIMER_TAB_ID);
  }
} catch {
  TIMER_TAB_ID =
    "tab_" + Math.random().toString(36).substring(2, 12);
}

/* ==========================================
   FUNÇÕES GERAIS
   ========================================== */

function showScreen(id) {
  document.querySelectorAll(".wrap > section").forEach(section => {
    section.classList.add("hidden");
  });

  $(id)?.classList.remove("hidden");
}

function showError(id, message) {
  if ($(id)) {
    $(id).textContent = message;
  }
}

function toast(message) {
  const element = $("toast");
  if (!element) return;

  element.textContent = message;
  element.classList.add("show");

  setTimeout(() => {
    element.classList.remove("show");
  }, 3000);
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
  const safeSeconds = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(safeSeconds / 60);
  const remaining = safeSeconds % 60;

  return (
    String(minutes).padStart(2, "0") +
    ":" +
    String(remaining).padStart(2, "0")
  );
}

function stopTeacherTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function clearNextRoundTimeout() {
  if (nextRoundTimeout) {
    clearTimeout(nextRoundTimeout);
    nextRoundTimeout = null;
  }
}

/* ==========================================
   INICIALIZAÇÃO DO FIREBASE
   ========================================== */

async function initialize() {
  try {
    if (typeof firebase === "undefined") {
      throw new Error("Bibliotecas Firebase não foram carregadas.");
    }

    if (
      typeof firebaseReady === "undefined" ||
      !firebaseReady
    ) {
      throw new Error("Verifique o arquivo firebase-config.js.");
    }

    auth = firebase.auth();
    db = firebase.database();

    await auth.signInAnonymously();

    currentUser = auth.currentUser;

    if (!currentUser) {
      throw new Error("Não foi possível autenticar o usuário.");
    }

    console.log("Firebase autenticado:", currentUser.uid);

    db.ref(".info/connected").on("value", snapshot => {
      const connected = snapshot.val() === true;
      setConnection(connected);
      console.log("Conexão com Realtime Database:", connected);
    });

  } catch (error) {
    console.error("Erro na inicialização do Firebase:", error);

    setConnection(false);

    toast("Erro ao conectar ao Firebase: " + error.message);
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
  if (!currentUser || !db) {
    toast("Aguarde a conexão com o Firebase.");
    return;
  }

  const duration = Number($("duration").value);

  if (!Number.isInteger(duration) || duration < 1 || duration > 60) {
    showError(
      "teacherError",
      "Informe um tempo entre 1 e 60 minutos."
    );
    return;
  }

  showError("teacherError", "");

  const button = $("createRoom");
  button.disabled = true;

  try {
    let created = false;
    let code = "";
    let roomRef = null;

    for (let attempt = 0; attempt < 10; attempt++) {
      code = randomCode();
      roomRef = db.ref("rooms/" + code);

      const roomData = {
        owner: currentUser.uid,
        status: "waiting",
        duration: duration,
        remainingSeconds: duration * 60,
        round: 0,
        createdAt: Date.now(),
        players: {},
        matches: {},
        presence: {}
      };

      const result = await roomRef.transaction(room => {
        if (room !== null) {
          return;
        }

        return roomData;
      });

      if (result.committed) {
        created = true;
        break;
      }
    }

    if (!created) {
      throw new Error("Não foi possível gerar um código disponível.");
    }

    const verification = await roomRef.once("value");
    const savedRoom = verification.val();

    console.log("Sala gravada no Firebase:", savedRoom);

    if (
      !savedRoom ||
      !savedRoom.owner ||
      !savedRoom.status
    ) {
      throw new Error("Os dados da sala não foram encontrados após a gravação.");
    }

    currentRoomCode = code;
    currentRoomRef = roomRef;
    currentRoom = savedRoom;

    lastProcessedRound = null;

    listenRoom();

    showScreen("teacherRoom");

    toast("Sala criada com sucesso! Código: " + code);

  } catch (error) {
    console.error("Erro ao criar sala:", error);

    showError(
      "teacherError",
      "Erro ao criar sala: " + error.message
    );

  } finally {
    button.disabled = false;
  }
}

/* ==========================================
   ENTRAR NA SALA
   ========================================== */

$("joinRoom")?.addEventListener("click", joinRoom);

async function joinRoom() {
  if (!currentUser || !db) {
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
    showError("studentError", "Digite um nome de 2 a 20 caracteres.");
    return;
  }

  showError("studentError", "");

  const button = $("joinRoom");
  button.disabled = true;

  try {
    const roomRef = db.ref("rooms/" + code);

    const roomSnapshot = await roomRef.once("value");

    if (!roomSnapshot.exists()) {
      showError(
        "studentError",
        "Sala não encontrada. Confira o código informado."
      );
      return;
    }

    const roomData = roomSnapshot.val();

    console.log("Sala encontrada:", roomData);

    if (roomData.status !== "waiting") {
      showError(
        "studentError",
        "Essa sala já começou ou foi encerrada."
      );
      return;
    }

    const players = roomData.players || {};

    const duplicateName = Object.entries(players).some(
      ([uid, player]) =>
        uid !== currentUser.uid &&
        player.active !== false &&
        String(player.name || "").trim().toLowerCase() ===
        name.toLowerCase()
    );

    if (duplicateName) {
      showError(
        "studentError",
        "Esse nome já está sendo utilizado."
      );
      return;
    }

    const oldPlayer = players[currentUser.uid] || {};

    const playerData = {
      name: name,
      score: oldPlayer.score || 0,
      wins: oldPlayer.wins || 0,
      draws: oldPlayer.draws || 0,
      losses: oldPlayer.losses || 0,
      joinedAt: oldPlayer.joinedAt || Date.now(),
      active: true
    };

    await roomRef
      .child("players/" + currentUser.uid)
      .set(playerData);

    console.log("Aluno cadastrado com sucesso:", playerData);

    const verification = await roomRef
      .child("players/" + currentUser.uid)
      .once("value");

    if (!verification.exists()) {
      throw new Error("O cadastro não foi encontrado após a gravação.");
    }

    const updatedRoomSnapshot = await roomRef.once("value");
    const updatedRoom = updatedRoomSnapshot.val();

    if (!updatedRoom || updatedRoom.status !== "waiting") {
      await roomRef
        .child("players/" + currentUser.uid)
        .remove();

      showError(
        "studentError",
        "A sala começou ou foi encerrada durante sua entrada."
      );
      return;
    }

    currentRoomCode = code;
    currentRoomRef = roomRef;
    currentRoom = updatedRoom;

    console.log("Cadastro confirmado:", verification.val());

    // Registra a presença do aluno no Firebase
    startStudentPresence(roomRef);

    listenRoom();

    showScreen("studentRoom");

    toast("Você entrou na sala!");

  } catch (error) {
    console.error("Erro ao entrar na sala:", error);

    showError(
      "studentError",
      "Erro ao entrar na sala: " + error.message
    );

  } finally {
    button.disabled = false;
  }
}

/* ==========================================
   PRESENÇA DOS ALUNOS
   ========================================== */

// ALUNO: registrar presença e configurar desconexão

function startStudentPresence(roomRef) {
  if (!currentUser || !db) return;

  const connectedRef = db.ref(".info/connected");

  const playerPresenceRef = roomRef.child(
    "presence/" + currentUser.uid
  );

  if (studentConnectionListener) {
    connectedRef.off("value", studentConnectionListener);
  }

  studentConnectionListener = snapshot => {
    if (snapshot.val() !== true) return;

    playerPresenceRef.onDisconnect()
      .set({
        online: false,
        disconnectedAt: firebase.database.ServerValue.TIMESTAMP
      })
      .then(() => {
        return playerPresenceRef.set({
          online: true,
          connectedAt: firebase.database.ServerValue.TIMESTAMP
        });
      })
      .then(() => {
        console.log("Presença registrada:", currentUser.uid);
      })
      .catch(error => {
        console.error("Erro ao registrar presença:", error);
      });
  };

  connectedRef.on("value", studentConnectionListener);
}


// PROFESSOR: acompanhar presença dos alunos

function startPresenceMonitoring() {
  if (!currentRoomRef || !currentUser || !currentRoom) return;

  const path = currentRoomRef.toString();

  if (presenceListener && presenceRoomPath === path) return;

  // Remove acompanhamento anterior, se existir
  stopPresenceMonitoring();

  presenceRoomPath = path;
  presenceRef = currentRoomRef.child("presence");

  presenceListener = snapshot => {
    const presence = snapshot.val() || {};
    const players = currentRoom?.players || {};

    Object.entries(players).forEach(([uid, player]) => {
      if (player.active === false) return;

      const state = presence[uid];

      // Sem registro de presença, não eliminar o aluno
      if (!state) return;

      if (state.online === false) {
        if (disconnectTimers[uid]) return;

        const disconnectedAt = state.disconnectedAt;

        console.log(
          "Aluno desconectado:",
          player.name,
          "- aguardando reconexão."
        );

        disconnectTimers[uid] = setTimeout(() => {
          delete disconnectTimers[uid];

          handlePlayerDisconnect(uid, disconnectedAt);

        }, DISCONNECT_GRACE_MS);

      } else {
        // O aluno voltou antes de completar os 20 segundos
        if (disconnectTimers[uid]) {
          clearTimeout(disconnectTimers[uid]);
          delete disconnectTimers[uid];

          console.log("Aluno reconectado:", player.name);
        }
      }
    });
  };

  presenceRef.on("value", presenceListener);
}


// Parar monitoramento de presença

function stopPresenceMonitoring() {
  if (presenceRef && presenceListener) {
    presenceRef.off("value", presenceListener);
  }

  presenceRef = null;
  presenceListener = null;
  presenceRoomPath = null;

  Object.keys(disconnectTimers).forEach(uid => {
    clearTimeout(disconnectTimers[uid]);
    delete disconnectTimers[uid];
  });
}


// PROFESSOR: confirmar saída definitiva

async function handlePlayerDisconnect(uid, disconnectedAt) {
  if (!currentRoomRef || !currentUser) return;

  try {
    const result = await currentRoomRef.transaction(room => {

      if (!room) return;
      if (room.owner !== currentUser.uid) return;
      if (room.status !== "playing") return;

      const player = room.players?.[uid];

      if (!player || player.active === false) return;

      const presence = room.presence?.[uid];

      // Confirma que o aluno continua desconectado
      if (!presence || presence.online !== false) return;

      // Impede utilizar uma desconexão antiga
      if (
        disconnectedAt != null &&
        presence.disconnectedAt !== disconnectedAt
      ) {
        return;
      }

      // Marca o aluno como fora da atividade
      player.active = false;
      player.leftAt = Date.now();

      // Procura a partida do aluno
      Object.values(room.matches || {}).forEach(match => {

        if (match.status !== "active") return;

        if (match.x !== uid && match.o !== uid) return;

        const opponentId =
          match.x === uid ? match.o : match.x;

        const opponent = room.players?.[opponentId];
        const opponentPresence = room.presence?.[opponentId];

        // Se os dois jogadores estiverem desconectados
        if (
          !opponent ||
          opponent.active === false ||
          opponentPresence?.online === false
        ) {
          match.status = "draw";
          match.winner = null;
          match.abandoned = true;

          // Se o adversário também estiver desconectado,
          // ele também sai dos próximos sorteios
          if (
            opponent &&
            opponentPresence?.online === false
          ) {
            opponent.active = false;
            opponent.leftAt = Date.now();
          }

          // Empate: um ponto para cada jogador
          player.score = (player.score || 0) + DRAW_POINTS;
          player.draws = (player.draws || 0) + 1;

          if (opponent && opponent.active === false) {
            opponent.score = (opponent.score || 0) + DRAW_POINTS;
            opponent.draws = (opponent.draws || 0) + 1;
          }

          return;
        }

        // Adversário vence por W.O.
        match.status = "win";
        match.winner = opponentId;
        match.forfeit = true;

        opponent.score = (opponent.score || 0) + WIN_POINTS;
        opponent.wins = (opponent.wins || 0) + 1;

        player.losses = (player.losses || 0) + 1;
      });

      return room;
    });

    if (result.committed) {
      console.log("Aluno removido dos próximos sorteios:", uid);

      toast("Um aluno saiu da atividade. As partidas foram atualizadas.");
    }

  } catch (error) {
    console.error("Erro ao processar desconexão:", error);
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
      stopTeacherTimer();
      clearNextRoundTimeout();
      stopPresenceMonitoring();

      toast("A sala não está mais disponível.");

      showScreen("home");
      return;
    }

    currentRoom = snapshot.val();

    if (currentUser.uid === currentRoom.owner) {
      startPresenceMonitoring();
      renderTeacher();
    } else {
      renderStudent();
    }
  };

  currentRoomRef.on("value", roomListener, error => {
    console.error("Erro ao acompanhar sala:", error);
    toast("Erro ao atualizar a sala: " + error.message);
  });
}

/* ==========================================
   PROFESSOR: ATUALIZAR TELA
   ========================================== */

function renderTeacher() {
  const room = currentRoom;
  const players = room.players || {};

  const playerList = Object.entries(players).filter(
    ([, player]) => player.active !== false
  );

  $("teacherCode").textContent = currentRoomCode;
  $("playerCount").textContent = playerList.length;
  $("roundCount").textContent = room.round || 0;

  $("teacherTimer").textContent = formatTime(
    room.remainingSeconds || 0
  );

  $("waitingText").textContent =
    room.status === "waiting"
      ? "Compartilhe o código com os alunos."
      : room.status === "playing"
        ? "As partidas estão acontecendo."
        : "Atividade encerrada.";

  $("roomStatus").textContent =
    room.status === "waiting"
      ? "Aguardando"
      : room.status === "playing"
        ? "Em andamento"
        : "Encerrada";

  $("waitingActions").classList.toggle(
    "hidden",
    room.status !== "waiting"
  );

  $("playingActions").classList.toggle(
    "hidden",
    room.status !== "playing"
  );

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
    clearNextRoundTimeout();
  }
}

/* ==========================================
   CLASSIFICAÇÃO
   ========================================== */

function sortPlayers(players) {
  return Object.values(players).sort((a, b) => {
    const scoreDifference = (b.score || 0) - (a.score || 0);

    if (scoreDifference !== 0) return scoreDifference;

    const winDifference = (b.wins || 0) - (a.wins || 0);

    if (winDifference !== 0) return winDifference;

    return String(a.name || "").localeCompare(
      String(b.name || "")
    );
  });
}

function renderLeaderboard(players) {
  const ranking = sortPlayers(players);

  $("leaderboard").innerHTML = ranking.map((player, index) => `
    <div class="leader">
      <span>${index + 1}º</span>
      <div>
        <b>${escapeHTML(player.name)}</b>
        <small>
          ${player.wins || 0} vitórias ·
          ${player.draws || 0} empates ·
          ${player.losses || 0} derrotas
          ${player.active === false ? " · Saiu" : ""}
        </small>
      </div>
      <strong>${player.score || 0} pts</strong>
    </div>
  `).join("") || "<p>A classificação aparecerá aqui.</p>";
}

/* ==========================================
   CONFRONTOS DO PROFESSOR
   ========================================== */

function renderTeacherMatches(matches) {
  const entries = Object.entries(matches);

  $("teacherMatches").innerHTML = entries.map(([, match]) => {
    const players = currentRoom.players || {};

    const x = players[match.x]?.name || "Jogador X";

    const o = match.o
      ? players[match.o]?.name || "Jogador O"
      : "Folga";

    let status = "Aguardando";

    if (match.status === "active") {
      status = "Em andamento";
    } else if (match.status === "draw") {
      status = match.abandoned
        ? "Partida abandonada - empate"
        : "Empate";
    } else if (match.status === "win") {
      const winnerName = players[match.winner]?.name || "Vencedor";

      status = match.forfeit
        ? "W.O. - Vitória de " + winnerName
        : "Vitória de " + winnerName;
    } else if (match.status === "bye") {
      status = "Folga - 1 ponto";
    }

    return `
      <div class="match">
        <div>
          <b>${escapeHTML(x)} × ${escapeHTML(o)}</b>
          <small>${escapeHTML(status)}</small>
        </div>
        <span class="pill">
          ${match.status === "active" ? "●" : "✓"}
        </span>
      </div>
    `;
  }).join("") || "<p>Os confrontos aparecerão aqui.</p>";
}

/* ==========================================
   COPIAR CÓDIGO
   ========================================== */

$("copyCode")?.addEventListener("click", async () => {
  if (!currentRoomCode) return;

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
  // Somente alunos ativos participam do sorteio
  const activePlayers = Object.keys(players).filter(
    uid => players[uid].active !== false
  );

  const shuffled = shuffle(activePlayers);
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

    // Jogador que ficou sem adversário recebe um ponto
    if (!o && players[x]) {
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
  if (!currentRoomRef || !currentRoom || !currentUser) return;

  const button = $("startGame");
  button.disabled = true;

  try {
    const result = await currentRoomRef.transaction(room => {
      if (!room || room.owner !== currentUser.uid) return;
      if (room.status !== "waiting") return;

      room.players = room.players || {};

      const activePlayers = Object.values(room.players).filter(
        player => player.active !== false
      );

      if (activePlayers.length < 2) return;

      room.round = 1;
      room.status = "playing";
      room.remainingSeconds = room.duration * 60;
      room.matches = createMatches(room.players);
      room.timerLease = null;

      return room;
    });

    if (!result.committed) {
      toast("É necessário ter pelo menos dois alunos.");
      return;
    }

    lastProcessedRound = null;
    toast("Primeira rodada iniciada!");

  } catch (error) {
    console.error("Erro ao iniciar jogo:", error);
    toast("Não foi possível iniciar a atividade.");
  } finally {
    button.disabled = false;
  }
}

/* ==========================================
   CRONÔMETRO
   ========================================== */

function startTeacherTimer() {
  if (timerInterval) return;

  timerInterval = setInterval(async () => {
    if (!currentRoomRef || !currentUser) return;

    try {
      await currentRoomRef.transaction(room => {
        if (!room || room.owner !== currentUser.uid) return;
        if (room.status !== "playing") return;

        const now = Date.now();
        const lease = room.timerLease;

        if (
          lease &&
          lease.tabId !== TIMER_TAB_ID &&
          lease.expiresAt > now
        ) {
          return;
        }

        room.timerLease = {
          tabId: TIMER_TAB_ID,
          expiresAt: now + 4000
        };

        room.remainingSeconds = Math.max(
          0,
          (room.remainingSeconds || 0) - 1
        );

        if (room.remainingSeconds === 0) {
          finishActiveMatches(room);
          room.timerLease = null;
        }

        return room;
      });
    } catch (error) {
      console.error("Erro no cronômetro:", error);
    }
  }, 1000);
}

/* ==========================================
   FINALIZAR PARTIDAS ATIVAS
   ========================================== */

function finishActiveMatches(room) {
  Object.values(room.matches || {}).forEach(match => {
    if (match.status !== "active") return;

    match.status = "draw";
    match.winner = null;

    const playerX = room.players?.[match.x];
    const playerO = room.players?.[match.o];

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
  if (!currentRoomRef || !currentUser) return;

  const minutes = Number($("extraMinutes").value);

  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) {
    toast("Digite um valor entre 1 e 60 minutos.");
    return;
  }

  try {
    const result = await currentRoomRef.transaction(room => {
      if (!room || room.owner !== currentUser.uid) return;
      if (room.status !== "playing") return;

      room.remainingSeconds =
        (room.remainingSeconds || 0) + minutes * 60;

      return room;
    });

    if (!result.committed) {
      toast("Não foi possível adicionar tempo.");
      return;
    }

    $("extraMinutes").value = 2;
    toast("Tempo adicionado!");

  } catch (error) {
    console.error("Erro ao adicionar tempo:", error);
    toast("Erro ao adicionar tempo.");
  }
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

  if (lastProcessedRound === round || nextRoundTimeout) return;

  nextRoundTimeout = setTimeout(() => {
    nextRoundTimeout = null;
    nextRound(round);
  }, 4000);
}

/* ==========================================
   PROFESSOR: PRÓXIMA RODADA
   ========================================== */

async function nextRound(expectedRound) {
  if (changingRound || !currentRoomRef || !currentUser) return;

  changingRound = true;

  try {
    const result = await currentRoomRef.transaction(room => {
      if (!room || room.owner !== currentUser.uid) return;
      if (room.status !== "playing") return;
      if (room.round !== expectedRound) return;

      const matches = Object.values(room.matches || {});

      const finished =
        matches.length > 0 &&
        matches.every(match =>
          ["win", "draw", "bye"].includes(match.status)
        );

      if (!finished) return;

      const activePlayers = Object.values(room.players || {})
        .filter(player => player.active !== false);

      // Menos de dois participantes: encerra a atividade
      if (activePlayers.length < 2) {
        room.status = "ended";
        room.remainingSeconds = 0;
        room.timerLease = null;

        return room;
      }

      room.round = (room.round || 0) + 1;
      room.remainingSeconds = room.duration * 60;
      room.matches = createMatches(room.players || {});
      room.timerLease = null;

      return room;
    });

    if (result.committed) {
      lastProcessedRound = null;

      if (result.snapshot.val()?.status === "ended") {
        toast("A atividade foi encerrada: não há participantes suficientes.");
      } else {
        toast("Nova rodada sorteada!");
      }

    } else {
      lastProcessedRound = null;

      setTimeout(() => {
        checkRoundFinished();
      }, 2000);
    }

  } catch (error) {
    console.error("Erro ao criar próxima rodada:", error);

    lastProcessedRound = null;

    setTimeout(() => {
      checkRoundFinished();
    }, 2000);

  } finally {
    changingRound = false;
  }
}

/* ==========================================
   PROFESSOR: ENCERRAR ATIVIDADE
   ========================================== */

$("endGame")?.addEventListener("click", async () => {
  if (!currentRoomRef || !currentUser) return;

  const confirmed = confirm(
    "Deseja realmente encerrar a atividade?"
  );

  if (!confirmed) return;

  stopTeacherTimer();
  clearNextRoundTimeout();

  try {
    const result = await currentRoomRef.transaction(room => {
      if (!room || room.owner !== currentUser.uid) return;

      room.status = "ended";
      room.remainingSeconds = 0;
      room.timerLease = null;

      return room;
    });

    if (result.committed) {
      toast("Atividade encerrada!");
    } else {
      toast("Não foi possível encerrar a atividade.");
    }

  } catch (error) {
    console.error("Erro ao encerrar atividade:", error);
    toast("Erro ao encerrar a atividade.");
  }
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

  $("studentTimer").textContent = formatTime(
    room.remainingSeconds || 0
  );

  $("myScore").textContent = (player.score || 0) + " pontos";

  renderStudentRanking(room.players || {});

  if (player.active === false) {
    $("gameTitle").textContent = "Você saiu da atividade";

    $("gameSubtitle").textContent =
      "Você não participará dos próximos sorteios.";

    $("myGame").classList.add("hidden");
    $("byeMessage").classList.add("hidden");
    $("endedMessage").classList.add("hidden");

    $("turnPill").textContent = "Desconectado";

    return;
  }

  if (room.status === "waiting") {
    $("gameTitle").textContent = "Aguardando o professor";

    $("gameSubtitle").textContent =
      "Você já está na sala! Aguarde o início.";

    $("myGame").classList.add("hidden");
    $("byeMessage").classList.remove("hidden");

    $("byeMessage").textContent =
      "Aguarde o professor iniciar a atividade.";

    $("endedMessage").classList.add("hidden");
    $("turnPill").textContent = "Aguardando";

    return;
  }

  if (room.status === "ended") {
    $("gameTitle").textContent = "Atividade encerrada!";

    $("gameSubtitle").textContent =
      "Confira sua pontuação e classificação.";

    $("myGame").classList.add("hidden");
    $("byeMessage").classList.add("hidden");
    $("endedMessage").classList.remove("hidden");

    $("turnPill").textContent = "Encerrada";

    return;
  }

  $("endedMessage").classList.add("hidden");

  const matchEntry = Object.entries(room.matches || {}).find(
    ([, match]) =>
      match.x === currentUser.uid ||
      match.o === currentUser.uid
  );

  if (!matchEntry) {
    $("gameTitle").textContent = "Aguardando confronto";

    $("gameSubtitle").textContent =
      "Seu próximo confronto será exibido em instantes.";

    $("myGame").classList.add("hidden");
    $("byeMessage").classList.add("hidden");

    return;
  }

  const [matchId, match] = matchEntry;

  if (match.status === "bye") {
    $("gameTitle").textContent = "Você ganhou uma folga!";

    $("gameSubtitle").textContent =
      "Aguarde a próxima rodada.";

    $("myGame").classList.add("hidden");
    $("byeMessage").classList.remove("hidden");

    $("byeMessage").textContent =
      "Nesta rodada você não tem adversário e recebeu 1 ponto.";

    $("turnPill").textContent = "Folga";

    return;
  }

  $("myGame").classList.remove("hidden");
  $("byeMessage").classList.add("hidden");

  const isX = match.x === currentUser.uid;

  const opponentId = isX ? match.o : match.x;
  const opponent = room.players?.[opponentId];

  $("gameTitle").textContent = "Rodada " + room.round;

  $("gameSubtitle").textContent =
    "Jogue com atenção e boa sorte!";

  $("opponentX").textContent = isX
    ? player.name
    : opponent?.name || "Adversário";

  $("opponentO").textContent = isX
    ? opponent?.name || "Adversário"
    : player.name;

  const mySymbol = isX ? "X" : "O";
  const isMyTurn = match.turn === mySymbol;

  $("turnPill").textContent =
    match.status !== "active"
      ? "Partida finalizada"
      : isMyTurn
        ? "Sua vez"
        : "Vez do adversário";

  const board = match.board || [
    "", "", "", "", "", "", "", "", ""
  ];

  document.querySelectorAll("[data-cell]").forEach(button => {
    const index = Number(button.dataset.cell);
    const value = board[index] || "";

    button.textContent = value;

    button.classList.toggle("is-o", value === "O");
    button.classList.toggle("is-x", value === "X");

    button.disabled =
      match.status !== "active" ||
      !isMyTurn ||
      value !== "";

    button.onclick = () => {
      playMove(matchId, index);
    };
  });

  const feedback = $("gameFeedback");

  if (match.status === "active") {
    feedback.textContent = isMyTurn
      ? "Escolha uma casa no tabuleiro."
      : "Aguardando a jogada do adversário...";

  } else if (match.status === "draw") {
    feedback.textContent =
      "Empate! Cada jogador ganhou 1 ponto.";

  } else if (match.status === "win") {
    feedback.textContent =
      match.winner === currentUser.uid
        ? "Você venceu! Ganhou 3 pontos!"
        : match.forfeit
          ? "Seu adversário saiu. Você venceu por W.O. e ganhou 3 pontos!"
          : "Seu adversário venceu esta partida.";
  }
}

/* ==========================================
   CLASSIFICAÇÃO DO ALUNO
   ========================================== */

function renderStudentRanking(players) {
  const ranking = sortPlayers(players);

  $("studentRanking").innerHTML = ranking.map((player, index) => `
    <div class="leader">
      <span>${index + 1}º</span>
      <div>
        <b>${escapeHTML(player.name)}</b>
      </div>
      <strong>${player.score || 0} pts</strong>
    </div>
  `).join("") || "<p>A classificação aparecerá aqui.</p>";
}

/* ==========================================
   VERIFICAR VENCEDOR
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
    if (
      board[a] &&
      board[a] === board[b] &&
      board[a] === board[c]
    ) {
      return board[a];
    }
  }

  return null;
}

/* ==========================================
   ALUNO: REALIZAR JOGADA
   ========================================== */

async function playMove(matchId, cellIndex) {
  if (!currentRoomRef || !currentUser) return;

  if (
    !Number.isInteger(cellIndex) ||
    cellIndex < 0 ||
    cellIndex > 8
  ) {
    return;
  }

  try {
    const result = await currentRoomRef.transaction(room => {
      if (!room || room.status !== "playing") return;

      const match = room.matches?.[matchId];

      if (!match || match.status !== "active") return;

      const player = room.players?.[currentUser.uid];

      if (!player || player.active === false) return;

      const isX = match.x === currentUser.uid;
      const isO = match.o === currentUser.uid;

      if (!isX && !isO) return;

      const mySymbol = isX ? "X" : "O";

      if (match.turn !== mySymbol) return;

      match.board = match.board || [
        "", "", "", "", "", "", "", "", ""
      ];

      if (match.board[cellIndex] !== "") return;

      match.board[cellIndex] = mySymbol;

      const winner = checkWinner(match.board);

      if (winner) {
        const winnerId = winner === "X" ? match.x : match.o;
        const loserId = winner === "X" ? match.o : match.x;

        const winnerPlayer = room.players?.[winnerId];
        const loserPlayer = room.players?.[loserId];

        if (!winnerPlayer || !loserPlayer) return;

        match.status = "win";
        match.winner = winnerId;

        winnerPlayer.score =
          (winnerPlayer.score || 0) + WIN_POINTS;

        winnerPlayer.wins =
          (winnerPlayer.wins || 0) + 1;

        loserPlayer.losses =
          (loserPlayer.losses || 0) + 1;

      } else if (match.board.every(cell => cell !== "")) {
        const playerX = room.players?.[match.x];
        const playerO = room.players?.[match.o];

        if (!playerX || !playerO) return;

        match.status = "draw";

        playerX.score =
          (playerX.score || 0) + DRAW_POINTS;

        playerO.score =
          (playerO.score || 0) + DRAW_POINTS;

        playerX.draws =
          (playerX.draws || 0) + 1;

        playerO.draws =
          (playerO.draws || 0) + 1;

      } else {
        match.turn = mySymbol === "X" ? "O" : "X";
      }

      return room;
    });

    if (!result.committed) {
      toast("Jogada não realizada. Confira se é sua vez.");
    }

  } catch (error) {
    console.error("Erro ao realizar jogada:", error);
    toast("Erro ao realizar jogada: " + error.message);
  }
}

/* ==========================================
   INICIAR A APLICAÇÃO
   ========================================== */

initialize();


