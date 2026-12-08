import { initializeApp } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js";
import {
  doc,
  getDoc,
  getFirestore,
  serverTimestamp,
  setDoc,
} from "https://www.gstatic.com/firebasejs/13.2.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyB2tz9ui8clpJKSHB7T9y9sFo3qzu6eEbM",
  authDomain: "dr-geradores.firebaseapp.com",
  projectId: "dr-geradores",
  storageBucket: "dr-geradores.firebasestorage.app",
  messagingSenderId: "794049918576",
  appId: "1:794049918576:web:ef44991ebd677d861c26b5",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const firestore = getFirestore(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export function currentUser() {
  return auth.currentUser;
}

export async function loginWithGoogle() {
  return signInWithPopup(auth, provider);
}

export async function logoutFromFirebase() {
  return signOut(auth);
}

export async function loadWorkspace() {
  if (!auth.currentUser) return null;
  const snapshot = await getDoc(doc(firestore, "workspaces", "dr-geradores"));
  return snapshot.exists() ? snapshot.data().payload : null;
}

export async function saveWorkspace(payload) {
  if (!auth.currentUser) return false;
  await setDoc(doc(firestore, "workspaces", "dr-geradores"), {
    payload,
    updatedAt: serverTimestamp(),
    updatedBy: auth.currentUser.email || auth.currentUser.uid,
  });
  return true;
}
