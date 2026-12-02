-- new_tab: the page's site opens in a new tab instead of inside the hub,
-- by choice or because the site refuses framing (refused is set).
ALTER TABLE pages ADD COLUMN new_tab boolean NOT NULL DEFAULT false;
UPDATE pages SET new_tab = true WHERE refused <> '';
