-- Login facultatif : raccourci pour se connecter par mot de passe. Le compte reste lié à son adresse e-mail (clé du compte), la personne
-- peut toujours passer par Google ; elle se connecte par mot de passe avec son login ou avec son adresse.
ALTER TABLE utilisateurs
  ADD COLUMN login VARCHAR(40) NULL,
  ADD UNIQUE KEY uq_utilisateurs_login (login);
