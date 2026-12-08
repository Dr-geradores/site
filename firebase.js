import { initializeApp } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js";
import {
  doc,
  collection,
  getDoc,
  getDocs,
  getFirestore,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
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
export const ownerEmail = "albanosandre57@gmail.com";

export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export function currentUser() {
  return auth.currentUser;
}

export function loginWithPassword(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

export async function registerPassword(email, password) {
  const { user } = await createUserWithEmailAndPassword(auth, email, password);
  try {
    await sendEmailVerification(user);
  } finally {
    await signOut(auth);
  }
}

export function resetPassword(email) {
  return sendPasswordResetEmail(auth, email);
}

export async function logoutFromFirebase() {
  return signOut(auth);
}

export async function loadProfile(user) {
  if (!user?.emailVerified || !user.email) return null;
  const email = user.email.toLowerCase();
  if (email === ownerEmail) return { name: user.displayName || "Administrador", email, role: "admin", active: true };
  const snapshot = await getDoc(doc(firestore, "teamAccess", email));
  return snapshot.exists() ? { email, ...snapshot.data() } : null;
}

export async function listTeam() {
  const snapshot = await getDocs(collection(firestore, "teamAccess"));
  return snapshot.docs.map(entry => ({ email: entry.id, ...entry.data() }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export async function addTeamMember({ name, email, role }) {
  const ref = doc(firestore, "teamAccess", email);
  await runTransaction(firestore, async transaction => {
    if ((await transaction.get(ref)).exists() || email === ownerEmail) {
      throw new Error("Este e-mail já tem acesso cadastrado.");
    }
    transaction.set(ref, { name, role, active: true });
  });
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

export async function listDriverJobs(email) {
  const snapshot = await getDocs(query(collection(firestore, "driverJobs"),
    where("driverEmail", "==", email), where("active", "==", true)));
  return snapshot.docs.map(entry => ({ ...entry.data(), id: entry.id }));
}

export async function readDriverJob(id) {
  const snapshot = await getDoc(doc(firestore, "driverJobs", id));
  return snapshot.exists() ? { ...snapshot.data(), id } : null;
}

export async function saveEventAssignment(payload, id, assignment) {
  const job = doc(firestore, "driverJobs", id);
  const workspace = doc(firestore, "workspaces", "dr-geradores");
  await runTransaction(firestore, async transaction => {
    const previous = await transaction.get(job);
    const current = previous.data();
    const started = current?.operation?.stage && current.operation.stage !== "assigned";
    if (assignment && started) {
      const fixed = ["driverEmail", "vehicleId", "generatorId", "checklist"];
      if (fixed.some(key => JSON.stringify(current[key]) !== JSON.stringify(assignment[key]))) {
        throw new Error("A operação já começou. Motorista, caminhão, gerador e checklist ficam vinculados ao evento.");
      }
    }
    if (assignment) transaction.set(job, { ...assignment, operation: current?.operation ?? { stage: "assigned", fuel: [] } });
    else if (previous.exists()) transaction.update(job, { active: false });
    transaction.set(workspace, { payload, updatedAt: serverTimestamp(), updatedBy: auth.currentUser.email });
  });
}

export async function recordDriverJob(id, updateOperation) {
  const ref = doc(firestore, "driverJobs", id);
  return runTransaction(firestore, async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("Evento indisponível.");
    const job = snapshot.data();
    if (job.driverEmail !== auth.currentUser?.email?.toLowerCase()) {
      throw new Error("O evento foi atribuído a outro motorista.");
    }
    const operation = updateOperation(job);
    transaction.update(ref, { operation });
    return { ...job, operation, id };
  });
}
