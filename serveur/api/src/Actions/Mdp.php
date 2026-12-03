<?php
declare(strict_types=1);

namespace Lpc\Actions;

use Lpc\Config;
use Lpc\Contexte;
use Lpc\Db;
use Lpc\Erreur;
use Lpc\MotDePasse;
use Lpc\Temps;
use Lpc\Valide;

/**
 * Connexion par mot de passe : connexion (sans jeton), changement par la personne, et activation, réinitialisation ou retrait par
 * un administrateur (mot de passe généré, ou choisi par l'administrateur ; dans les deux cas la personne est invitée à le changer).
 */
final class Mdp
{
    private const MSG_ECHEC = 'Adresse ou mot de passe incorrect';

    /**
     * Seule action publique : échange adresse + mot de passe contre un jeton de session. Même réponse que le compte existe ou non,
     * temps de calcul comparable, essais limités par adresse et par réseau.
     *
     * @param array<string,mixed> $req
     * @return array<string,mixed>
     */
    public static function connexion(Config $config, Db $db, array $req): array
    {
        $data = Valide::donnees($req);
        $identifiant = strtolower(Valide::espaces($data['identifiant'] ?? $data['email'] ?? ''));   // login, ou adresse e-mail (si elle contient « @ »)
        $mdp = $data['mot_de_passe'] ?? '';
        if ($identifiant === '' || !is_string($mdp) || $mdp === '' || strlen($mdp) > 1024) {
            throw new Erreur('invalid', self::MSG_ECHEC);
        }
        $pdo = $db->principale();
        $st = $pdo->prepare('SELECT id, email, statut, mdp_hash, mdp_a_changer FROM utilisateurs WHERE ' . (str_contains($identifiant, '@') ? 'email' : 'login') . ' = ?');
        $st->execute([$identifiant]);
        $u = $st->fetch();
        // Les essais sont comptés par compte (login ou adresse, c'est le même), ou par identifiant tapé s'il ne correspond à personne.
        $cleA = $u !== false ? MotDePasse::cleCompte((int) $u['id']) : MotDePasse::cleAdresse($identifiant);
        $cleR = MotDePasse::cleReseau();
        MotDePasse::verifierEssais($pdo, $cleA, $cleR);

        $hash = $u !== false && $u['mdp_hash'] !== null ? (string) $u['mdp_hash'] : MotDePasse::hacher('inconnu');   // même coût de calcul dans tous les cas
        $bon = password_verify($mdp, $hash);
        if (!$bon || $u === false || $u['mdp_hash'] === null || $u['statut'] !== 'actif' || (string) $u['email'] === $config->emailAdmin()) {
            MotDePasse::noterEchec($pdo, $cleA, $cleR);
            throw new Erreur('invalid', self::MSG_ECHEC);
        }
        MotDePasse::effacerEchecs($pdo, $cleA);
        if (password_needs_rehash($hash, PASSWORD_DEFAULT)) {
            $pdo->prepare('UPDATE utilisateurs SET mdp_hash = ? WHERE id = ?')->execute([MotDePasse::hacher($mdp), $u['id']]);
        }
        return ['ok' => true, 'token' => MotDePasse::ouvrirSession($pdo, (int) $u['id']), 'a_changer' => (int) $u['mdp_a_changer'] === 1];
    }

    /**
     * La personne choisit son mot de passe (elle donne l'actuel). Les autres sessions ouvertes par mot de passe sont coupées.
     *
     * @param array<string,mixed> $req
     * @return array<string,mixed>
     */
    public static function changer(Contexte $c, array $req): array
    {
        if ($c->user->id === null || $c->user->accueil) {
            throw new Erreur('forbidden', 'Connexion requise');
        }
        $data = Valide::donnees($req);
        $pdo = $c->db->principale();
        $st = $pdo->prepare('SELECT mdp_hash FROM utilisateurs WHERE id = ?');
        $st->execute([$c->user->id]);
        $hash = $st->fetchColumn();
        if (!is_string($hash) || $hash === '') {
            throw new Erreur('forbidden', 'La connexion par mot de passe n’est pas activée pour votre compte');
        }
        $cleA = MotDePasse::cleCompte($c->user->id);
        $cleR = MotDePasse::cleReseau();
        MotDePasse::verifierEssais($pdo, $cleA, $cleR);
        $ancien = $data['ancien'] ?? '';
        if (!is_string($ancien) || $ancien === '' || !password_verify($ancien, $hash)) {
            MotDePasse::noterEchec($pdo, $cleA, $cleR);
            throw new Erreur('invalid', 'Mot de passe actuel incorrect');
        }
        MotDePasse::effacerEchecs($pdo, $cleA);
        $nouveau = MotDePasse::exiger($data['nouveau'] ?? '', $c->user->email);
        if ($nouveau === $ancien) {
            throw new Erreur('invalid', 'Le nouveau mot de passe doit être différent de l’actuel');
        }
        $pdo->prepare('UPDATE utilisateurs SET mdp_hash = ?, mdp_a_changer = 0, mdp_modifie_le = ? WHERE id = ?')
            ->execute([MotDePasse::hacher($nouveau), Temps::maintenant(), $c->user->id]);
        $jeton = $req['token'] ?? null;
        MotDePasse::fermerSessions($pdo, $c->user->id, is_string($jeton) && str_starts_with($jeton, MotDePasse::PREFIXE) ? $jeton : null);
        return ['ok' => true, 'mdp' => ['actif' => true, 'a_changer' => false]];
    }

    /**
     * Administrateur : mode « generer » (mot de passe aléatoire, montré une seule fois), « definir » (mot de passe choisi par l'administrateur)
     * ou « retirer » (la personne ne peut plus se connecter que par Google). Activer et réinitialiser sont la même opération. La personne
     * est invitée à changer le mot de passe donné ; ses sessions ouvertes par mot de passe sont coupées.
     * Mêmes droits que pour gérer l'accès de la personne ; seul l'administrateur général touche à un compte qui a un rôle d'administration.
     *
     * @param array<string,mixed> $req
     * @return array<string,mixed>
     */
    public static function adminSet(Contexte $c, array $req): array
    {
        $d = $c->droits();
        if (!$d->estAdminQuelconque()) {
            throw new Erreur('forbidden', 'Réservé à un administrateur');
        }
        $data = Valide::donnees($req);
        $mode = (string) ($data['mode'] ?? '');
        if (!in_array($mode, ['generer', 'definir', 'retirer'], true)) {
            throw new Erreur('invalid', 'Mode invalide');
        }
        $email = strtolower(Valide::espaces($data['email'] ?? ''));
        Acces::refuserCompteAdmin($c, $email);
        $pdo = $c->db->principale();
        $st = $pdo->prepare('SELECT id, statut FROM utilisateurs WHERE email = ?');
        $st->execute([$email]);
        $cible = $st->fetch();
        if ($cible === false) {
            throw new Erreur('not_found', 'Adresse introuvable');
        }
        $id = (int) $cible['id'];
        if ($cible['statut'] !== 'actif') {
            throw new Erreur('invalid', 'Validez d’abord l’accès de cette personne');
        }
        if (!$d->estAdmin()) {
            if (!$d->peutAdministrerUtilisateur($id)) {
                throw new Erreur('forbidden', 'Cette personne n’est pas dans votre périmètre');
            }
            $st = $pdo->prepare("SELECT 1 FROM attributions WHERE utilisateur_id = ? AND role IN ('admin', 'admin_site', 'admin_promo') LIMIT 1");
            $st->execute([$id]);
            if ($st->fetchColumn() !== false) {
                throw new Erreur('forbidden', 'Le mot de passe d’un administrateur ne se gère que depuis le compte administrateur général');
            }
        }

        $mdp = null;
        $login = isset($data['login']) && Valide::espaces($data['login']) !== '' ? MotDePasse::login($data['login']) : null;   // login facultatif : donné ou modifié en même temps
        if ($mode === 'generer') {
            $mdp = MotDePasse::generer();
        } elseif ($mode === 'definir') {
            $mdp = MotDePasse::exiger($data['mot_de_passe'] ?? '', $email);
        }
        $pdo->beginTransaction();
        try {
            if ($mdp === null) {
                $pdo->prepare('UPDATE utilisateurs SET mdp_hash = NULL, mdp_a_changer = 0, login = NULL, mdp_modifie_le = ? WHERE id = ?')->execute([Temps::maintenant(), $id]);   // le login est libéré
                MotDePasse::fermerSessions($pdo, $id);
            } else {
                MotDePasse::activer($pdo, $id, $mdp, $login);
            }
            MotDePasse::effacerEchecs($pdo, MotDePasse::cleCompte($id));
            Acces::journal($pdo, $c, 'mdp_' . $mode, 'utilisateur:' . $id, '');
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }
        $r = Acces::reponse($c);
        if ($mode === 'generer') {
            $r['mot_de_passe'] = $mdp;   // visible une seule fois, dans cette réponse
        }
        return $r;
    }
}
