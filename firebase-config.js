
const firebaseConfig = {
  apiKey: "SUA_API_KEY",
  authDomain: "SEU_PROJETO.firebaseapp.com",
  databaseURL: "https://SEU_PROJETO-default-rtdb.firebaseio.com",
  projectId: "SEU_PROJETO",
  storageBucket: "SEU_PROJETO.firebasestorage.app",
  messagingSenderId: "SEU_SENDER_ID",
  appId: "SEU_APP_ID"
};

// Verifica se as configurações foram preenchidas
const firebaseReady =
  firebaseConfig.apiKey !== "SUA_API_KEY" &&
  firebaseConfig.projectId !== "SEU_PROJETO" &&
  firebaseConfig.databaseURL.startsWith("https://");

// Inicializa o Firebase
if (firebaseReady) {
  firebase.initializeApp(firebaseConfig);
}
