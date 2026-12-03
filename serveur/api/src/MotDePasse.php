<?php
declare(strict_types=1);

namespace Lpc;

/**
 * Connexion par mot de passe (option activée par un administrateur, en plus de Google) : règles du mot de passe, génération,
 * sessions et limitation des essais. Le mot de passe n'est jamais stocké (password_hash) ; la session est un jeton aléatoire dont
 * seul le SHA-256 est enregistré.
 */
final class MotDePasse
{
    /** Distingue un jeton de session d'un jeton Google (un JWT commence par « eyJ »). */
    public const PREFIXE = 'lpc1.';
    public const LONGUEUR_MIN = 10;
    public const LONGUEUR_MAX = 72;          // limite de bcrypt : au-delà, la fin serait ignorée en silence
    public const SESSION_JOURS = 30;
    public const ESSAIS_PAR_ADRESSE = 8;
    public const ESSAIS_PAR_RESEAU = 40;
    public const FENETRE_S = 900;

    /** Sans caractères ambigus (0/O, 1/l/I) : le mot de passe se dicte et se recopie sans erreur. */
    private const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

    /** Mot de passe aléatoire, 12 caractères en trois groupes : « Xk7m-Qp3t-Rn9w ». */
    public static function generer(): string
    {
        $c = '';
        for ($i = 0; $i < 12; $i++) {
            $c .= self::ALPHABET[random_int(0, strlen(self::ALPHABET) - 1)];
        }
        return implode('-', str_split($c, 4));
    }

    /** Règles d'un mot de passe choisi par une personne ou par un administrateur. */
    public static function exiger(mixed $mdp, string $email = ''): string
    {
        if (!is_string($mdp) || $mdp === '') {
            throw new Erreur('invalid', 'Mot de passe manquant');
        }
        if (mb_strlen($mdp) < self::LONGUEUR_MIN) {
            throw new Erreur('invalid', 'Le mot de passe doit faire au moins ' . self::LONGUEUR_MIN . ' caractères');
        }
        if (strlen($mdp) > self::LONGUEUR_MAX) {
            throw new Erreur('invalid', 'Le mot de passe est trop long (' . self::LONGUEUR_MAX . ' caractères au plus)');
        }
        if ($email !== '' && strtolower($mdp) === strtolower($email)) {
            throw new Erreur('invalid', 'Le mot de passe ne peut pas être l’adresse e-mail');
        }
        return $mdp;
    }

    public static function hacher(string $mdp): string
    {
        return password_hash($mdp, PASSWORD_DEFAULT);
    }

    /** Login (raccourci de connexion lié au compte, qui garde son adresse) : 3 à 40 caractères (lettres, chiffres, « . », « _ », « - »), sans « @ » pour ne pas être pris pour une adresse ; insensible à la casse. */
    public static function login(mixed $v): string
    {
        $l = strtolower(Valide::espaces($v));
        if (preg_match('/^[a-z0-9][a-z0-9._-]{2,39}$/', $l) !== 1) {
            throw new Erreur('invalid', 'Login invalide : 3 à 40 caractères, lettres, chiffres, « . », « _ » ou « - » (sans accent ni espace)');
        }
        return $l;
    }

    /** Refuse un login déjà pris par une autre personne. */
    public static function exigerLoginLibre(\PDO $pdo, string $login, ?int $sauf = null): void
    {
        $st = $pdo->prepare('SELECT id FROM utilisateurs WHERE login = ? AND id <> ?');
        $st->execute([$login, $sauf ?? 0]);
        if ($st->fetchColumn() !== false) {
            throw new Erreur('invalid', 'Ce login est déjà utilisé');
        }
    }

    /**
     * Donne (ou réinitialise) le mot de passe d'une personne, avec éventuellement son login : le mot de passe est « à changer » et ses sessions sont coupées.
     * À appeler dans une transaction.
     */
    public static function activer(\PDO $pdo, int $utilisateurId, string $mdpClair, ?string $login = null): void
    {
        if ($login !== null) {
            self::exigerLoginLibre($pdo, $login, $utilisateurId);
            $pdo->prepare('UPDATE utilisateurs SET login = ? WHERE id = ?')->execute([$login, $utilisateurId]);
        }
        $pdo->prepare('UPDATE utilisateurs SET mdp_hash = ?, mdp_a_changer = 1, mdp_modifie_le = ? WHERE id = ?')
            ->execute([self::hacher($mdpClair), Temps::maintenant(), $utilisateurId]);
        self::fermerSessions($pdo, $utilisateurId);
    }

    /** Ouvre une session et renvoie le jeton en clair (à ne montrer qu'une fois). */
    public static function ouvrirSession(\PDO $pdo, int $utilisateurId): string
    {
        $pdo->prepare('DELETE FROM sessions_mdp WHERE expire_le < ?')->execute([Temps::maintenant()]);
        $jeton = self::PREFIXE . Ids::jeton();
        $pdo->prepare('INSERT INTO sessions_mdp (utilisateur_id, jeton_hash, cree_le, expire_le) VALUES (?, ?, ?, ?)')
            ->execute([$utilisateurId, Ids::hacher($jeton), Temps::maintenant(), Temps::depuis(self::SESSION_JOURS * 86400)]);
        return $jeton;
    }

    /** Adresse de la personne à qui appartient ce jeton de session, ou null s'il est inconnu, expiré ou si son mot de passe a été retiré. */
    public static function adresseDuJeton(\PDO $pdo, string $jeton): ?string
    {
        $st = $pdo->prepare(
            'SELECT u.email FROM sessions_mdp s JOIN utilisateurs u ON u.id = s.utilisateur_id
             WHERE s.jeton_hash = ? AND s.expire_le > ? AND u.mdp_hash IS NOT NULL'
        );
        $st->execute([Ids::hacher($jeton), Temps::maintenant()]);
        $r = $st->fetchColumn();
        return $r === false ? null : (string) $r;
    }

    public static function fermerSession(\PDO $pdo, string $jeton): void
    {
        $pdo->prepare('DELETE FROM sessions_mdp WHERE jeton_hash = ?')->execute([Ids::hacher($jeton)]);
    }

    /** Coupe toutes les sessions d'une personne, sauf celle dont le jeton est donné. */
    public static function fermerSessions(\PDO $pdo, int $utilisateurId, ?string $sauf = null): void
    {
        if ($sauf === null) {
            $pdo->prepare('DELETE FROM sessions_mdp WHERE utilisateur_id = ?')->execute([$utilisateurId]);
            return;
        }
        $pdo->prepare('DELETE FROM sessions_mdp WHERE utilisateur_id = ? AND jeton_hash <> ?')->execute([$utilisateurId, Ids::hacher($sauf)]);
    }

    // ---------- Limitation des essais ----------

    public static function cleAdresse(string $email): string
    {
        return hash('sha256', 'e:' . strtolower($email));
    }

    /** Un seul compteur par compte, que la personne se présente avec son login ou son adresse. */
    public static function cleCompte(int $utilisateurId): string
    {
        return hash('sha256', 'u:' . $utilisateurId);
    }

    public static function cleReseau(): string
    {
        return hash('sha256', 'i:' . (string) ($_SERVER['REMOTE_ADDR'] ?? ''));
    }

    /** Refuse la tentative si cette adresse ou ce réseau a trop échoué récemment. */
    public static function verifierEssais(\PDO $pdo, string $cleAdresse, string $cleReseau): void
    {
        $st = $pdo->prepare('SELECT COUNT(*) FROM essais_connexion WHERE cle = ? AND essaye_le >= ?');
        $depuis = Temps::depuis(-self::FENETRE_S);
        $st->execute([$cleAdresse, $depuis]);
        $parAdresse = (int) $st->fetchColumn();
        $st->execute([$cleReseau, $depuis]);
        $parReseau = (int) $st->fetchColumn();
        if ($parAdresse >= self::ESSAIS_PAR_ADRESSE || $parReseau >= self::ESSAIS_PAR_RESEAU) {
            throw new Erreur('forbidden', 'Trop d’essais : réessayez dans quelques minutes');
        }
    }

    public static function noterEchec(\PDO $pdo, string $cleAdresse, string $cleReseau): void
    {
        $pdo->prepare('DELETE FROM essais_connexion WHERE essaye_le < ?')->execute([Temps::depuis(-self::FENETRE_S)]);
        $ins = $pdo->prepare('INSERT INTO essais_connexion (cle, essaye_le) VALUES (?, ?)');
        $now = Temps::maintenant();
        $ins->execute([$cleAdresse, $now]);
        $ins->execute([$cleReseau, $now]);
    }

    public static function effacerEchecs(\PDO $pdo, string $cleAdresse): void
    {
        $pdo->prepare('DELETE FROM essais_connexion WHERE cle = ?')->execute([$cleAdresse]);
    }
}
