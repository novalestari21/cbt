// firebase-config.js
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyDHPweUmhVaD1NhhdPnjQck3qJksoAHMhw",
  authDomain: "cbt-bu-nova.firebaseapp.com",
  databaseURL: "https://cbt-bu-nova-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "cbt-bu-nova",
  storageBucket: "cbt-bu-nova.firebasestorage.app",
  messagingSenderId: "464247781905",
  appId: "1:464247781905:web:87e874c72abf635aa0cfb0"
};

export const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
export const auth = getAuth(app);
