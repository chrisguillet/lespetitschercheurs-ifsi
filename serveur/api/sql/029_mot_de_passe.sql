-- Connexion par mot de passe, en plus de Google, pour les personnes qu'un administrateur a activées.
-- mdp_hash : empreinte password_hash() (jamais le mot de passe) ; NULL = connexion par mot de passe non activée.
-- mdp_a_changer : 1 tant que la personne n'a pas choisi son propre mot de passe (donné ou réinitialisé par un administrateur).
ALTER TABLE utilisateurs
  ADD COLUMN mdp_hash VARCHAR(255) NULL,
  ADD COLUMN mdp_a_changer TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN mdp_modifie_le DATETIME NULL;

-- Sessions ouvertes par mot de passe : seul le SHA-256 du jeton est enregistré (comme pour les invitations).
CREATE TABLE sessions_mdp (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  utilisateur_id BIGINT UNSIGNED NOT NULL,
  jeton_hash CHAR(64) NOT NULL,
  cree_le DATETIME NOT NULL,
  expire_le DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sessions_mdp_jeton (jeton_hash),
  KEY ix_sessions_mdp_utilisateur (utilisateur_id),
  CONSTRAINT fk_sessions_mdp_utilisateur FOREIGN KEY (utilisateur_id) REFERENCES utilisateurs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Essais de connexion ratés, comptés par adresse et par origine réseau (clés hachées) pour limiter les tentatives.
CREATE TABLE essais_connexion (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cle CHAR(64) NOT NULL,
  essaye_le DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY ix_essais_connexion (cle, essaye_le)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
