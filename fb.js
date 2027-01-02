import {initializeApp} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {getAuth,GoogleAuthProvider,signInWithPopup,signInWithRedirect,onAuthStateChanged,signOut} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {initializeFirestore,getFirestore,collection,onSnapshot,doc,writeBatch,setDoc,addDoc,deleteDoc,updateDoc,query,where,serverTimestamp,increment} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
const app=initializeApp({apiKey:"AIzaSyCWBnGbkzM3oVwdsbMhvFlLf4U8y8A7_mw",authDomain:"zbfutbol.firebaseapp.com",projectId:"zbfutbol",storageBucket:"zbfutbol.firebasestorage.app",messagingSenderId:"58641354010",appId:"1:58641354010:web:e3d547c7810926548cb0a3"});
const auth=getAuth(app);
let fs;try{fs=initializeFirestore(app,{experimentalAutoDetectLongPolling:true})}catch(e){fs=getFirestore(app)}
const snapDoc=s=>s.exists()?{id:s.id,...s.data()}:null;
window.ZBFB={
  onAuth:cb=>onAuthStateChanged(auth,u=>cb(u?u.uid:null)),
  signIn:async()=>{const p=new GoogleAuthProvider();p.setCustomParameters({prompt:"select_account"});
    try{await signInWithPopup(auth,p)}catch(e){if(e&&(e.code==="auth/popup-blocked"||e.code==="auth/operation-not-supported-in-this-environment"))await signInWithRedirect(auth,p);else if(e&&(e.code==="auth/popup-closed-by-user"||e.code==="auth/cancelled-popup-request"))return;else throw e}},
  signOut:()=>signOut(auth),
  // Joc antic (porra)
  watch:(cb,err)=>onSnapshot(collection(fs,"porra"),s=>cb(s.docs.map(d=>[d.id,d.data()])),err),
  create:async(uid,data)=>{const b=writeBatch(fs);b.set(doc(fs,"porra",uid),data);b.set(doc(fs,"aliases",data.key),{uid});await b.commit()},
  update:(uid,data)=>setDoc(doc(fs,"porra",uid),data),
  // Fantasy: lectures en directe i escriptures permeses per les regles
  doc:(path,cb,err)=>onSnapshot(doc(fs,path),s=>cb(snapDoc(s)),err||(()=>cb(null))),
  col:(path,cb,w,err)=>onSnapshot(w?query(collection(fs,path),where(...w)):collection(fs,path),s=>cb(s.docs.map(d=>({id:d.id,...d.data()}))),err||(()=>cb([]))),
  add:(path,data)=>addDoc(collection(fs,path),data).then(r=>r.id),
  set:(path,data)=>setDoc(doc(fs,path),data),
  setTs:(path,data)=>setDoc(doc(fs,path),{...data,ts:serverTimestamp()}),
  profile:async(uid,data)=>{const b=writeBatch(fs);b.set(doc(fs,"g_profiles",uid),data);b.set(doc(fs,"g_aliases",data.key),{uid});await b.commit()},
  patch:(path,data)=>updateDoc(doc(fs,path),data),
  del:(path)=>deleteDoc(doc(fs,path)),
  // Analítica pròpia sense galetes: només comptadors agregats per dia
  an:(day,obj)=>setDoc(doc(fs,"g_an",day),Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,increment(v)])),{merge:true}),
  suggest:(text,contact,lang)=>addDoc(collection(fs,"g_suggest"),{text,contact,lang,at:serverTimestamp()}),
};
window.dispatchEvent(new Event("zbfb"));
