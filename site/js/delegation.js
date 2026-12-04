/* Administration déléguée : demandes de changement de nom, invitations personnelles, rôles par site et par promo.
   Réservé aux administrateurs (général, de site ou de promo) : le serveur contrôle le périmètre de chaque action.
   Script classique : partage la portée globale avec les autres fichiers de js/ (ordre de chargement : voir index.html). */
"use strict";
/* ---------- Administration déléguée ---------- */

let demandesNom = [], invitationsAdmin = [], doublonsAdmin = [], reglesChat = null, lienPersonnel = null;
let mdpFrais = null;   // mot de passe généré, montré une seule fois : { email, mdp } (effacé à la déconnexion)

// Connexion par mot de passe (fiche d'une personne) : activer, réinitialiser (généré ou choisi par l'administrateur), retirer.
function blocMotDePasse(a) {
  const frais = mdpFrais && mdpFrais.email === a.email
    ? `<div class="note" role="status">✅ Mot de passe provisoire de cette personne : copiez-le maintenant, il ne sera plus affiché.
        <div class="grow"><input readonly value="${esc(mdpFrais.mdp)}" aria-label="Mot de passe provisoire" onfocus="this.select()" style="min-width:200px;font-family:monospace"><button type="button" class="btn sm" data-mp="copier" data-mdp="${esc(mdpFrais.mdp)}">Copier</button></div></div>` : "";
  const etat = a.mdp ? (a.mdp_a_changer ? "Activée : mot de passe provisoire, pas encore changé par la personne." : "Activée : la personne a choisi son propre mot de passe.")
    : "Non activée : la personne se connecte avec Google.";
  const login = a.login ? ` Login : <b>${esc(a.login)}</b> (elle peut aussi se connecter avec son adresse e-mail, ou avec Google).` : " Pas de login : elle se connecte avec son adresse e-mail.";
  return `<div class="sect"><b>Connexion par mot de passe</b><div class="meta">${etat}${a.mdp ? login : ""}</div>${frais}
    <div class="grow" data-mp="form"><input data-mp="login" value="${esc(a.login || "")}" maxlength="40" autocomplete="off" autocapitalize="none" placeholder="login (facultatif)" aria-label="Login de connexion (facultatif)" style="width:170px"><select data-mp="mode" aria-label="Mot de passe : généré ou choisi"><option value="generer">Générer un mot de passe</option><option value="definir">Choisir le mot de passe</option></select>
      <input data-mp="mdp" type="text" class="hidden" autocomplete="off" maxlength="72" placeholder="mot de passe (10 caractères minimum)" aria-label="Mot de passe à donner" style="min-width:240px">
      <button type="button" class="btn sm" data-mp="go">${a.mdp ? "Réinitialiser" : "Activer"}</button>${a.mdp ? ' <button type="button" class="btn sm sec del" data-mp="retirer">Retirer</button>' : ""}</div>
    <div class="meta">Vous donnez ce mot de passe à la personne ; elle est invitée à le changer dès sa première connexion. Un mot de passe généré n’est affiché qu’une fois.</div></div>`;
}
const ROLES_LIB = { admin: "Administrateur général", admin_site: "Admin de site", admin_promo: "Admin de promo", formateur: "Formateur", etudiant: "Étudiant" };
// Rôles que l'on peut attribuer, et type de périmètre attendu : e = établissement (site), p = promo.
const ROLES_ATTRIBUABLES = [["admin_site", "e"], ["admin_promo", "p"], ["formateur", "e"], ["etudiant", "p"]];

const adminDelegue = () => !!me && Array.isArray(me.roles) && me.roles.some(r => r.role === "admin_site" || r.role === "admin_promo");
const gereStructure = () => isSuper() || adminDelegue();
const sigDelegation = () => JSON.stringify([demandesNom, invitationsAdmin, doublonsAdmin, reglesChat]);

async function chargerDelegation() {
  if (!gereStructure()) return;
  try {
    const [n, i, d, rc] = await Promise.all([api("nom_demandes"), api("invitation_list"), api("doublons_list"), api("chat_regles")]);
    demandesNom = n.demandes || [];
    invitationsAdmin = i.invitations || [];
    doublonsAdmin = d.clusters || [];
    reglesChat = rc.regles || null;
  } catch (e) { if (e.code === "unauthorized") sessionError(e); }
}

// Périmètres proposés : [valeur, libellé, type] ; valeur « e:ID » (site) ou « p:ID » (promo).
function perimetres() {
  const l = [];
  structureAdmin.forEach(e => {
    l.push(["e:" + e.id, "Site · " + e.nom, "e"]);
    (e.promos || []).forEach(p => l.push(["p:" + p.id, e.nom + " · " + p.nom, "p"]));
  });
  return l;
}
const libPerimetre = (etab, promo) => {
  const v = promo ? "p:" + promo : etab ? "e:" + etab : "";
  const t = perimetres().find(x => x[0] === v);
  return t ? t[1] : "";
};

function blocNoms() {
  const l = demandesNom;
  return `<h3>✏️ Demandes de changement de nom (${l.length})</h3>` + (l.length
    ? `<div class="wrap"><table class="adm"><thead><tr><th>Personne</th><th>Nouveau prénom et nom</th><th>Demandé le</th><th>Actions</th></tr></thead><tbody>${l.map(d =>
      `<tr data-nid="${d.id}"><td>${esc(d.actuel)}</td><td><b>${esc(d.prenom)} ${esc(d.nom)}</b></td><td>${esc(fmtDT(d.cree_le))}</td>
        <td><button type="button" class="btn sm" data-dn="1">Accepter</button> <button type="button" class="btn sm sec del" data-dn="0">Refuser</button></td></tr>`).join("")}</tbody></table></div>`
    : '<div class="meta">Aucune demande en attente.</div>');
}

// Ajout direct : le compte est créé actif avec son rôle ; la personne n'a plus qu'à se connecter avec Google (cette adresse).
// Le formulaire s'ouvre dans une fenêtre (bouton « Ajouter une personne » de l'onglet Personnes).
function noteAjout() {
  return mdpFrais && mdpFrais.ajout
    ? `<div class="note" role="status">✅ Personne ajoutée (login <b>${esc(mdpFrais.login)}</b>). Mot de passe provisoire : copiez-le maintenant, il ne sera plus affiché.
        <div class="grow"><input readonly value="${esc(mdpFrais.mdp)}" aria-label="Mot de passe provisoire" onfocus="this.select()" style="min-width:200px;font-family:monospace"><button type="button" class="btn sm" data-mp="copier" data-mdp="${esc(mdpFrais.mdp)}">Copier</button></div></div>` : "";
}

function formAjout() {
  const per = perimetres();
  const opts = t => per.filter(x => x[2] === t).map(x => `<option value="${esc(x[0])}" data-t="${x[2]}">${esc(x[1])}</option>`).join("");
  return `<div class="meta">Crée directement l’accès, sans demande ni lien : la personne se connecte avec Google en utilisant exactement cette adresse. Si vous indiquez aussi un login, elle pourra en plus se connecter par mot de passe avec ce login (ou avec son adresse).</div>
    <div class="idgrid" data-aj="form"><label class="meta">Prénom <input data-aj="prenom" maxlength="60"></label>
      <label class="meta">Nom <input data-aj="nom" maxlength="60"></label>
      <label class="meta">Adresse e-mail <input data-aj="email" type="email" style="min-width:230px"></label>
      <label class="meta">Rôle <select data-aj="role"><option value="etudiant">Étudiant</option><option value="formateur">Formateur</option></select></label>
      <label class="meta">Promo ou site <select data-aj="perim">${opts("p")}${opts("e")}</select></label>
      <label class="meta">Login (facultatif) <input data-aj="login" maxlength="40" autocomplete="off" autocapitalize="none"></label>
      <label class="meta">Mot de passe <select data-aj="mdp"><option value="generer">généré</option><option value="definir">choisi</option></select></label>
      <label class="meta hidden" data-aj="mdpbox">Mot de passe choisi <input data-aj="mot_de_passe" type="text" autocomplete="off" maxlength="72" placeholder="10 caractères min." style="min-width:220px"></label>
      <div><button type="button" class="btn sm" data-aj="ajouter">Ajouter</button> <button type="button" class="btn sm sec" data-aj="annuler">Annuler</button></div></div>
    <div class="meta">Le choix du mot de passe n’est utilisé que si un login est indiqué. La personne devra le changer à sa première connexion.</div>`;
}

function ouvrirAjout() {
  if (!perimetres().length) return alert("Aucune promo ni aucun site dans votre périmètre.");
  $("ajbody").innerHTML = formAjout();
  $("ajmodal").classList.remove("hidden"); document.body.classList.add("modalopen");
  ajusterAjout($("ajbody").querySelector('[data-aj="form"]'));
  $("ajbody").querySelector('[data-aj="prenom"]').focus();
}
function fermerAjout() {
  $("ajmodal").classList.add("hidden"); $("ajbody").innerHTML = "";
  document.body.classList.remove("modalopen");
}

function blocInvitations() {
  const per = perimetres();
  const optsPromo = per.filter(x => x[2] === "p").map(x => `<option value="${esc(x[0])}">${esc(x[1])}</option>`).join("");
  const libType = i => i.type === "personnel" ? "Personnelle" : i.type === "groupe" ? "Groupe" : "Promo";
  const lib = i => i.actif ? "✅ active" : i.revoquee ? "révoquée" : i.usages >= i.max ? "épuisée" : "expirée";
  const frais = lienPersonnel ? `<div class="note" role="status">✅ Invitation créée : copiez le lien maintenant, il ne sera plus affiché ensuite.
      <div class="grow"><input readonly value="${esc(lienPersonnel)}" aria-label="Lien d’invitation" onfocus="this.select()" style="min-width:260px;flex:1"><button type="button" class="btn sm" data-ri="copier" data-code="${esc(lienPersonnel)}">Copier le lien</button></div></div>` : "";
  return `<h3>✉️ Invitations</h3>${frais}
    <div class="meta">Une invitation personnelle n’est utilisable que par l’adresse indiquée (connexion Google de cette adresse). Les invitations de promo se créent dans l’arbre ci-dessous.</div>
    ${per.length ? `<div class="grow" data-inv="form"><input data-ri="email" type="email" placeholder="adresse e-mail" aria-label="Adresse e-mail de la personne invitée" style="min-width:200px">
      <select data-ri="role" aria-label="Rôle"><option value="etudiant">Étudiant</option><option value="formateur">Formateur</option></select>
      <select data-ri="perim" aria-label="Périmètre">${optsPromo}</select>
      <label class="meta" style="margin:0">validité (jours)</label><input data-ri="jours" type="number" min="1" max="365" value="30" style="width:70px" aria-label="Validité en jours">
      <button type="button" class="btn sm" data-ri="creer">Créer l’invitation</button></div>` : '<div class="meta">Aucune promo dans votre périmètre.</div>'}
    ${invitationsAdmin.length ? `<div class="wrap"><table class="adm"><thead><tr><th>Type</th><th>Pour</th><th>Périmètre</th><th>Expire le</th><th>Utilisations</th><th>État</th><th></th></tr></thead><tbody>${invitationsAdmin.slice(0, 40).map(i => `<tr data-iid="${i.id}">
      <td>${esc(libType(i))}</td><td>${esc(i.email || (ROLES_LIB[i.role] || i.role))}</td><td>${esc(libPerimetre(i.etablissement_id, i.promo_id) || (i.groupe_id ? "groupe" : ""))}</td>
      <td>${esc(fmtDT(i.expire_le))}</td><td>${i.usages}/${i.max}</td><td>${lib(i)}</td><td>${i.actif ? '<button type="button" class="btn sm sec del" data-ri="revoquer">Révoquer</button>' : ""}</td></tr>`).join("")}</tbody></table></div>` : '<div class="meta">Aucune invitation créée.</div>'}`;
}

function blocRoles() {
  const per = perimetres();
  const actifs = acces.filter(a => a.statut === "actif");
  const roleOpts = ROLES_ATTRIBUABLES.filter(([r]) => isSuper() || r !== "admin_site").map(([r, t]) => `<option value="${r}" data-t="${t}">${esc(ROLES_LIB[r])}</option>`).join("");
  const chips = a => (a.attributions || []).map(r => `<span class="chip">${esc(ROLES_LIB[r.role] || r.role)}${r.perimetre ? ` <span class="meta">· ${esc(r.perimetre)}</span>` : ""}
      <button type="button" class="btn sm sec del" style="padding:0 6px" data-rr="${r.id}" aria-label="Retirer ce rôle">✕</button></span>`).join(" ") || '<span class="meta">aucun rôle visible</span>';
  return `<h3>🎭 Rôles par site et par promo</h3>
    <div class="meta">Un administrateur de site gère son établissement ; un administrateur de promo, sa promo. Les rôles se cumulent. Vous ne voyez et ne modifiez que ceux de votre périmètre.</div>
    ${actifs.length && per.length ? `<div class="grow" data-rol="form"><select data-rl="email" aria-label="Personne">${actifs.map(a => `<option value="${esc(a.email)}">${esc(a.prenom || a.email)} — ${esc(a.email)}</option>`).join("")}</select>
      <select data-rl="role" aria-label="Rôle à attribuer">${roleOpts}</select>
      <select data-rl="perim" aria-label="Périmètre">${per.map(x => `<option value="${esc(x[0])}" data-t="${x[2]}">${esc(x[1])}</option>`).join("")}</select>
      <button type="button" class="btn sm" data-rl="ajouter">Attribuer</button></div>` : '<div class="meta">Aucune personne active ou aucun périmètre à gérer.</div>'}
    ${actifs.length ? `<div class="wrap"><table class="adm"><thead><tr><th>Personne</th><th>Rôles</th></tr></thead><tbody>${actifs.map(a => `<tr><td>${esc(a.prenom || a.email)}<div class="meta">${esc(a.email)}</div></td><td>${chips(a)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
}

// Le périmètre proposé suit le rôle choisi : site pour admin de site et formateur, promo pour admin de promo et étudiant.
function ajusterPerimetres(form) {
  const role = form.querySelector('[data-rl="role"]'), per = form.querySelector('[data-rl="perim"]');
  if (!role || !per) return;
  const t = role.selectedOptions[0] ? role.selectedOptions[0].dataset.t : "p";
  let premier = null;
  [...per.options].forEach(o => { const ok = o.dataset.t === t; o.hidden = !ok; o.disabled = !ok; if (ok && !premier) premier = o; });
  if (per.selectedOptions[0] && per.selectedOptions[0].disabled && premier) per.value = premier.value;
}

async function lancerDelegation(b, appel, apres) {
  b.disabled = true;
  try {
    const res = await enCours("Enregistrement…", appel);
    if (apres) apres(res);
    await loadAdmin();
    renderAdmin();
  } catch (err) {
    b.disabled = false;
    if (err.code === "unauthorized") sessionError(err); else alert("Action impossible : " + err.message);
  }
}

// Ajout direct : un étudiant se rattache à une promo, un formateur à un site.
function ajusterAjout(form) {
  const role = form.querySelector('[data-aj="role"]'), per = form.querySelector('[data-aj="perim"]');
  const t = role.value === "formateur" ? "e" : "p";
  let premier = null;
  [...per.options].forEach(o => { const ok = o.dataset.t === t; o.hidden = !ok; o.disabled = !ok; if (ok && !premier) premier = o; });
  if (per.selectedOptions[0] && per.selectedOptions[0].disabled && premier) per.value = premier.value;
}
$("adminbox").addEventListener("change", e => {
  const f = e.target.closest('[data-rol="form"]');
  if (f && e.target.dataset.rl === "role") ajusterPerimetres(f);
  const m = e.target.closest('[data-mp="form"]');
  if (m && e.target.dataset.mp === "mode") m.querySelector('[data-mp="mdp"]').classList.toggle("hidden", e.target.value !== "definir");
});
$("ajmodal").addEventListener("change", e => {
  const a = e.target.closest('[data-aj="form"]');
  if (!a) return;
  if (e.target.dataset.aj === "role") ajusterAjout(a);
  if (e.target.dataset.aj === "mdp") a.querySelector('[data-aj="mdpbox"]').classList.toggle("hidden", e.target.value !== "definir");
});
$("ajmodal").addEventListener("click", e => {
  if (e.target === $("ajmodal") || e.target.closest("#ajclose") || e.target.closest('button[data-aj="annuler"]')) return fermerAjout();
  const b = e.target.closest('button[data-aj="ajouter"]');
  if (b) validerAjout(b);
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("ajmodal").classList.contains("hidden")) fermerAjout(); });
$("adminbox").addEventListener("click", e => { if (e.target.closest("button[data-aj-open]")) ouvrirAjout(); });

function validerAjout(b) {
  const f = b.closest('[data-aj="form"]'), v = k => f.querySelector(`[data-aj="${k}"]`).value.trim();
  if (!v("prenom") || !v("nom") || !v("email")) return alert("Indiquez le prénom, le nom et l’adresse e-mail de la personne.");
  const perim = v("perim");
  if (!perim) return alert("Choisissez la promo (étudiant) ou le site (formateur).");
  const data = { prenom: v("prenom"), nom: v("nom"), email: v("email"), role: v("role") };
  if (perim.startsWith("p:")) data.promo_id = perim.slice(2); else data.etablissement_id = perim.slice(2);
  const login = v("login");
  if (login) {
    data.login = login; data.mdp = v("mdp");
    if (data.mdp === "definir") { data.mot_de_passe = f.querySelector('[data-aj="mot_de_passe"]').value; if (data.mot_de_passe.length < 10) return alert("Le mot de passe doit faire au moins 10 caractères."); }
  }
  return lancerDelegation(b, () => api("utilisateur_add", { data }), res => { fermerAjout(); mdpFrais = res.mot_de_passe ? { email: data.email.toLowerCase(), login, mdp: res.mot_de_passe, ajout: true } : null; });
}
$("adminbox").addEventListener("click", async e => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.dn !== undefined) {
    const id = Number(b.closest("tr").dataset.nid);
    return lancerDelegation(b, () => api("nom_decision", { data: { id, accepte: b.dataset.dn === "1" } }), res => { demandesNom = res.demandes || []; });
  }
  if (b.dataset.ri === "copier") { try { await navigator.clipboard.writeText(b.dataset.code); b.textContent = "Copié ✓"; } catch (x) { prompt("Lien d’invitation :", b.dataset.code); } return; }
  if (b.dataset.ri === "revoquer") {
    if (!confirm("Révoquer cette invitation ? Elle ne pourra plus être utilisée.")) return;
    const id = Number(b.closest("tr").dataset.iid);
    return lancerDelegation(b, () => api("invitation_revoke", { data: { id } }), res => { invitationsAdmin = res.invitations || []; });
  }
  if (b.dataset.ri === "creer") {
    const f = b.closest('[data-inv="form"]'), v = k => f.querySelector(`[data-ri="${k}"]`).value;
    const email = v("email").trim(), role = v("role"), perim = v("perim");
    if (!email) return alert("Indiquez l’adresse e-mail de la personne invitée.");
    const data = { type: "personnel", email, role, jours: Number(v("jours")) || 30 };
    if (perim.startsWith("p:")) data.promo_id = perim.slice(2); else data.etablissement_id = perim.slice(2);
    return lancerDelegation(b, () => api("invitation_create", { data }), res => { lienPersonnel = res.invitation ? res.invitation.lien : null; });
  }
  if (b.dataset.pg !== undefined) mdpFrais = null;   // retour à la liste : le mot de passe provisoire n'est plus affiché
  if (b.dataset.mp === "copier") { try { await navigator.clipboard.writeText(b.dataset.mdp); b.textContent = "Copié ✓"; } catch (x) { prompt("Mot de passe provisoire :", b.dataset.mdp); } return; }
  if (b.dataset.mp === "go" || b.dataset.mp === "retirer") {
    const f = b.closest('[data-mp="form"]'), email = b.closest(".persfiche").dataset.k;
    const mode = b.dataset.mp === "retirer" ? "retirer" : f.querySelector('[data-mp="mode"]').value;
    const saisi = f.querySelector('[data-mp="mdp"]').value;
    if (mode === "retirer" && !confirm("Retirer la connexion par mot de passe ? La personne ne pourra plus se connecter qu’avec Google, et ses sessions ouvertes par mot de passe seront fermées.")) return;
    if (b.textContent.trim() === "Réinitialiser" && !confirm("Réinitialiser le mot de passe ? L’ancien ne fonctionnera plus et les sessions ouvertes par mot de passe seront fermées.")) return;
    if (mode === "definir" && saisi.length < 10) return alert("Le mot de passe doit faire au moins 10 caractères.");
    const data = { email, mode };
    const login = f.querySelector('[data-mp="login"]').value.trim();
    if (login && mode !== "retirer") data.login = login;
    if (mode === "definir") data.mot_de_passe = saisi;
    return lancerDelegation(b, () => api("mdp_admin_set", { data }), res => { mdpFrais = res.mot_de_passe ? { email, mdp: res.mot_de_passe } : null; });
  }
  if (b.dataset.rl === "ajouter") {
    const f = b.closest('[data-rol="form"]'), v = k => f.querySelector(`[data-rl="${k}"]`).value;
    const role = v("role"), perim = v("perim");
    const data = { email: v("email"), role };
    if (perim.startsWith("p:")) data.promo_id = perim.slice(2); else data.etablissement_id = perim.slice(2);
    return lancerDelegation(b, () => api("attribution_add", { data }), null);
  }
  if (b.dataset.rr !== undefined) {
    if (!confirm("Retirer ce rôle ?")) return;
    return lancerDelegation(b, () => api("attribution_remove", { data: { id: Number(b.dataset.rr) } }), null);
  }
});

/* ----- Doublons d'articles ----- */
function blocDoublons() {
  const l = doublonsAdmin;
  const art = (a, i, propose) => `<label class="dblart"><input type="radio" name="dp${i}" value="${esc(a.id)}" ${a.id === propose ? "checked" : ""}>
      <span><b>${esc(a.titre)}</b><span class="meta"> ${esc(a.auteur)}${a.parution ? " · " + esc(a.parution) : ""}${a.source ? " · " + esc(a.source) : ""}</span>
      <span class="meta dbl2">${a.doi ? "DOI " + esc(a.doi) + " · " : ""}${esc(a.lieu)} · ${a.fiches} fiche${a.fiches > 1 ? "s" : ""}${a.propositions ? ` · ${a.propositions} proposition${a.propositions > 1 ? "s" : ""}` : ""}${a.fichier ? " · 📎 pièce jointe" : ""}</span></span></label>`;
  return `<h3>🧬 Doublons d’articles (${l.length})</h3>` + (l.length
    ? `<div class="meta">Le même article saisi plusieurs fois (même DOI, ou même titre). Choisissez celui à garder : les fiches, commentaires, propositions et la pièce jointe des autres lui sont rattachés, puis les doublons sont supprimés. Une fusion est définitive.</div>`
      + l.map((g, i) => `<div class="dblgrp" data-dg="${i}"><div>${g.articles.map(a => art(a, i, g.propose)).join("")}</div>
        <div class="grow"><button type="button" class="btn sm" data-dmerge="${i}">Fusionner dans l’article choisi</button><button type="button" class="btn sm sec" data-dign="${i}">Ce ne sont pas des doublons</button></div></div>`).join("")
    : '<div class="meta">Aucun doublon détecté dans votre périmètre.</div>');
}

$("adminbox").addEventListener("click", async e => {
  const b = e.target.closest("button[data-dmerge], button[data-dign]");
  if (!b) return;
  const i = Number(b.dataset.dmerge ?? b.dataset.dign), g = doublonsAdmin[i];
  if (!g) return;
  const zone = b.closest(".dblgrp"), choix = zone.querySelector("input[type=radio]:checked");
  if (b.dataset.dign !== undefined) {
    if (!confirm("Marquer ces articles comme différents ? Ils ne seront plus proposés comme doublons.")) return;
    return lancerDelegation(b, () => api("doublons_ignore", { data: { ids: g.articles.map(a => a.id) } }), res => { doublonsAdmin = res.clusters || []; });
  }
  if (!choix) return;
  const principal = g.articles.find(a => a.id === choix.value), autres = g.articles.filter(a => a.id !== choix.value);
  const fiches = autres.reduce((n, a) => n + a.fiches, 0);
  if (!confirm(`Garder « ${principal.titre} » et fusionner ${autres.length} doublon${autres.length > 1 ? "s" : ""} dedans ?\n\n${fiches} fiche${fiches > 1 ? "s" : ""} de lecture ${fiches > 1 ? "seront rattachées" : "sera rattachée"} à l’article gardé. Les champs vides de l’article gardé sont complétés par ceux des doublons ; si plusieurs ont une pièce jointe, seule celle de l’article gardé est conservée.\n\nCette action est définitive.`)) return;
  return lancerDelegation(b, () => api("article_merge", { data: { principal: principal.id, doublons: autres.map(a => a.id) } }), res => {
    doublonsAdmin = res.clusters || [];
    if (typeof refresh === "function") refresh(true);
    setTimeout(() => alert(`Fusion faite : ${res.bilan.fiches} fiche${res.bilan.fiches > 1 ? "s" : ""} rattachée${res.bilan.fiches > 1 ? "s" : ""}.`), 50);
  });
});

/* ----- Membres du groupe et votes : accessible depuis « Membres et accès » (section Mon groupe) uniquement ----- */
function blocMembresVotes() {
  const g = groupeCourant();
  if (!g) return "";
  const vf = canWrite() ? votesAFaire(g) : 0;
  return `<div class="cardc" style="margin-bottom:12px"><b>👥 Membres du groupe « ${esc(g.nom)} »</b>
    <div class="meta">Ajouter ou retirer un membre, inviter un formateur, répondre aux votes du groupe.</div>
    <div class="grow" style="margin-top:6px"><button type="button" class="btn sm" id="gbtn">⚙️ Membres et votes${vf ? ` <span class="count">${vf}</span>` : ""}</button></div></div>`;
}
$("adminbox").addEventListener("click", e => { if (e.target.closest("#gbtn")) ouvrirGroupe(); });

/* ----- Chat : activation générale, par promo ou par groupe ----- */
function blocChat() {
  const r = reglesChat;
  if (!r) return "";
  const val = v => v === true ? "actif" : v === false ? "inactif" : "herite";
  const sel = (portee, cible, v, defaut) => `<select data-chp="${portee}" data-chc="${esc(cible)}" aria-label="Chat">
      <option value="herite" ${val(v) === "herite" ? "selected" : ""}>${esc(defaut)}</option><option value="actif" ${val(v) === "actif" ? "selected" : ""}>✅ Activé</option><option value="inactif" ${val(v) === "inactif" ? "selected" : ""}>⛔ Désactivé</option></select>`;
  const promos = structureAdmin.flatMap(e => (e.promos || []).map(p => ({ id: p.id, lib: `${e.nom} · ${p.nom}` })));
  const lignePromo = p => `<div class="chrow"><span>🎓 ${esc(p.lib)}</span>${sel("promo", p.id, r.promos[p.id], "Selon le réglage général")}</div>`;
  const ligneGroupe = g => {
    const pid = (promos.find(p => p.lib === `${g.etablissement} · ${g.promo}`) || {}).id;
    return `<div class="chrow"><span>👥 ${esc(g.promo)} · ${esc(g.nom)}</span>${sel("groupe", g.id, r.groupes[g.id], "Selon la promo")}</div>`;
  };
  return `<h3>💬 Chat</h3>
    <div class="meta">Le réglage le plus précis l’emporte : groupe, puis promo, puis réglage général. Sans réglage, le chat est activé. Un chat désactivé disparaît pour les personnes concernées ; l’historique est conservé jusqu’à son expiration (7 jours).</div>
    ${r.peut_general ? `<div class="chrow"><span><b>🌍 Tous les groupes</b></span>${sel("general", "", r.general, "Activé (par défaut)")}</div>` : ""}
    ${promos.length ? `<div class="meta" style="margin-top:6px">Par promo</div>${promos.map(lignePromo).join("")}` : ""}
    ${groupesAdmin.length ? `<div class="meta" style="margin-top:6px">Par groupe</div>${groupesAdmin.map(ligneGroupe).join("")}` : ""}`;
}
$("adminbox").addEventListener("change", async e => {
  const s = e.target.closest("select[data-chp]"); if (!s) return;
  s.disabled = true;
  try {
    const res = await api("chat_regle_set", { data: { portee: s.dataset.chp, cible: s.dataset.chc, valeur: s.value } });
    reglesChat = res.regles || reglesChat;
    applyResult(res);
    renderAdmin();
  } catch (err) {
    s.disabled = false;
    if (err.code === "unauthorized") sessionError(err); else alert("Réglage impossible : " + err.message);
  }
});

/* ----- Bac à sable : essayer l'application avec un compte de test par rôle (administrateur général) ----- */
// Jamais le compte d'une vraie personne : ces comptes sont fictifs, dans un établissement à part, et on y agit normalement.
function bandeauAs(nom) {
  document.getElementById("asbar")?.remove();
  const b = document.createElement("div");
  b.id = "asbar"; b.className = "asbar"; b.setAttribute("role", "status");
  b.innerHTML = `<span>🧪 Bac à sable · vous agissez comme <b>${esc(nom)}</b> (compte de test fictif). Rien de réel n’est touché ; ni notes, ni chat dans ce mode.</span><button type="button" class="btn sm" id="asquit">Quitter le bac à sable</button>`;
  document.body.prepend(b);
  document.body.classList.add("avec-asbar");
  $("asquit").onclick = () => { try { sessionStorage.removeItem("lpc_as"); } catch (e) { /* ignoré */ } location.reload(); };
}

async function ouvrirChoixAs() {
  document.getElementById("asmodal")?.remove();
  const m = document.createElement("div");
  m.id = "asmodal"; m.className = "modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true");
  m.innerHTML = '<div class="modalbox" style="max-width:560px"><div class="modalhead"><div><h2>🧪 Bac à sable</h2></div><button class="btn sm sec" id="asclose" type="button">✕ Fermer</button></div><div class="cmbox" id="asbody" style="padding:14px 18px 18px"><div class="meta">Chargement…</div></div></div>';
  document.body.appendChild(m);
  const fermer = () => m.remove();
  m.addEventListener("click", e => { if (e.target === m) fermer(); });
  $("asclose").onclick = fermer;
  const afficher = etat => {
    const p = etat.personas || [];
    $("asbody").innerHTML = `<div class="meta">Essayez l’application avec chaque rôle <b>sans prendre le compte d’une vraie personne</b> : des comptes fictifs (administrateurs, formateur, étudiants) dans un établissement à part, avec quelques lectures d’exemple. Vous pouvez y agir normalement ; les vraies personnes ne voient rien de tout cela.</div>
      ${p.length ? `<label for="assel">Compte de test</label><select id="assel">${p.map(x => `<option value="${esc(x.pid)}">${esc(x.nom)} — ${esc(x.role)}</option>`).join("")}</select>
        <div class="savebar"><button class="btn" id="asok" type="button">Essayer avec ce compte</button> <button class="btn sec" id="asreinit" type="button">↺ Remettre le bac à sable à zéro</button></div>`
      : `<div class="note">Le bac à sable n’existe pas encore.</div><div class="savebar"><button class="btn" id="asreinit" type="button">Créer le bac à sable</button></div>`}
      <div id="aserr" class="err" role="alert"></div>`;
    if ($("asok")) $("asok").onclick = () => { try { sessionStorage.setItem("lpc_as", $("assel").value); } catch (e) { alert("Impossible de mémoriser le choix dans ce navigateur."); return; } location.reload(); };
    $("asreinit").onclick = async () => {
      if (p.length && !confirm("Remettre le bac à sable à zéro ? Tout ce qui a été fait avec les comptes de test est supprimé et les données d’exemple sont recréées.")) return;
      $("asreinit").disabled = true;
      try { afficher(await enCours("Préparation du bac à sable…", () => api("bac_sable_reinit"))); }
      catch (e) { if (e.code === "unauthorized") return sessionError(e); $("aserr").textContent = "Impossible : " + e.message; $("asreinit").disabled = false; }
    };
  };
  try { afficher(await api("bac_sable_etat")); }
  catch (e) { if (e.code === "unauthorized") return sessionError(e); $("asbody").innerHTML = '<div class="err">Indisponible : ' + esc(e.message) + "</div>"; }
}
