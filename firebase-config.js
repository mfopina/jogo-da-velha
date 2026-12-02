
const firebaseConfig = {
  apiKey: "AIzaSyBNcgVHuZ7cT7fLKRJf-jdFFW1iW_u0Ik8",
  authDomain: "jogo-da-velha-turma.firebaseapp.com",
  databaseURL: "https://jogo-da-velha-turma-default-rtdb.firebaseio.com",
  projectId: "jogo-da-velha-turma",
  storageBucket: "jogo-da-velha-turma.firebasestorage.app",
  messagingSenderId: "951732079655",
  appId: "1:951732079655:web:a60a120fc8ebcc28b31202"
};

// Verifica se a configuração está preenchida
const firebaseReady =
  firebaseConfig.apiKey !== "AIzaSyBNcgVHuZ7cT7fLKRJf-jdFFW1iW_u0Ik8" &&
  firebaseConfig.databaseURL.startsWith("https://");

// Inicializa o Firebase
if (firebaseReady && !firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}
