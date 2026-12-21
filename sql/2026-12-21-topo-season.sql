-- Code review 2026-12-21, M6 : la chronique de Lia (TOPO) n'avait pas de saison.
-- Clé (matchday, league_slug) : la J14 de ligue-1 de 2025-2026 et celle de
-- 2026-2027 partageaient la même ligne, et une génération ratée affichait la
-- chronique de la saison passée.
--
-- À APPLIQUER EN PROD AVANT le push du code qui lit TOPO.season.
-- Coupure : la saison 2026-2027 a démarré le 2026-08-18 (SEASON.STARTED_AT) ;
-- aucune chronique n'a été écrite entre le 2026-05-18 et le 2026-08-24.

ALTER TABLE TOPO ADD COLUMN season VARCHAR(9) NOT NULL DEFAULT '' FIRST;

UPDATE TOPO SET season = IF(created_at >= '2026-08-18', '2026-2027', '2025-2026');

ALTER TABLE TOPO DROP PRIMARY KEY, ADD PRIMARY KEY (season, matchday, league_slug);
