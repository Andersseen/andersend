-- The blocks a template was built from, as JSON. NULL: its html and text were written by hand.
ALTER TABLE templates ADD COLUMN design TEXT;
