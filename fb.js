import {initializeApp} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {getAuth,GoogleAuthProvider,signInWithPopup,signInWithRedirect,onAuthStateChanged,signOut} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {getFirestore,collection,onSnapshot,doc,writeBatch,setDoc} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
const app=initializeApp({apiKey:"AIzaSyCWBnGbkzM3oVwdsbMhvFlLf4U8y8A7_mw",authDomain:"zbfutbol.firebaseapp.com",projectId:"zbfutbol",storageBucket:"zbfutbol.firebasestorage.app",messagingSenderId:"58641354010",appId:"1:58641354010:web:e3d547c7810926548cb0a3"});
const auth=getAuth(app),fs=getFirestore(app);
window.ZBFB={
  onAuth:cb=>onAuthStateChanged(auth,u=>cb(u?u.uid:null)),
  watch:(cb,err)=>onSnapshot(collection(fs,"porra"),s=>cb(s.docs.map(d=>[d.id,d.data()])),err),
  signIn:async()=>{const p=new GoogleAuthProvider();p.setCustomParameters({prompt:"select_account"});
    try{await signInWithPopup(auth,p)}catch(e){if(e&&(e.code==="auth/popup-blocked"||e.code==="auth/operation-not-supported-in-this-environment"))await signInWithRedirect(auth,p);else if(e&&e.code==="auth/popup-closed-by-user"||e&&e.code==="auth/cancelled-popup-request")return;else throw e}},
  signOut:()=>signOut(auth),
  create:async(uid,data)=>{const b=writeBatch(fs);b.set(doc(fs,"porra",uid),data);b.set(doc(fs,"aliases",data.key),{uid});await b.commit()},
  update:(uid,data)=>setDoc(doc(fs,"porra",uid),data)
};
window.dispatchEvent(new Event("zbfb"));
