<?php
declare(strict_types=1);

namespace Lpc\Actions;

use Lpc\Contexte;
use Lpc\Donnees;
use Lpc\MotDePasse;
use Lpc\Utilisateurs;

/** Ouverture et fermeture de session, et rafraîchissement des données. */
final class Session
{
    /**
     * init : qui suis-je, et les données utiles à l'écran. « migration » indique l'avancement de la migration : tant que les
     * sections des lots suivants (lectures, votes, suivi…) manquent, la réponse est partielle.
     *
     * @param array<string,mixed> $req
     * @return array<string,mixed>
     */
    public static function init(Contexte $c, array $req): array
    {
        // En mode « voir en tant que », la dernière connexion de la personne consultée n'est pas modifiée.
        if (!is_string($req['as'] ?? null) || $req['as'] === '') {
            Utilisateurs::toucherConnexion($c->db->principale(), $c->user);
        }
        return array_merge(
            ['ok' => true, 'me' => Profil::me($c)],
            Donnees::toutes($c),
            Donnees::admin($c),
            ['migration' => 'complet']
        );
    }

    /**
     * list : les mêmes données, sans « me ».
     *
     * @param array<string,mixed> $req
     * @return array<string,mixed>
     */
    public static function liste(Contexte $c, array $req): array
    {
        return array_merge(['ok' => true], Donnees::toutes($c), Donnees::admin($c), ['migration' => 'complet']);
    }

    /**
     * La présence est déjà retirée par le routeur (action « bye ») : rien d'autre à faire.
     *
     * @param array<string,mixed> $req
     * @return array<string,mixed>
     */
    public static function bye(Contexte $c, array $req): array
    {
        $jeton = $req['token'] ?? null;
        if (is_string($jeton) && str_starts_with($jeton, MotDePasse::PREFIXE) && !is_string($req['as'] ?? null)) {
            MotDePasse::fermerSession($c->db->principale(), $jeton);   // déconnexion : la session par mot de passe est fermée côté serveur
        }
        return ['ok' => true];
    }
}
