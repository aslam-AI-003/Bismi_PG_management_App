-- Migration 007: room photos for the public rooms page
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS photos JSONB DEFAULT '[]';

-- Public bucket: room photos are marketing images, anyone may view them. Uploads go through the backend only.
INSERT INTO storage.buckets (id, name, public) VALUES ('room-photos', 'room-photos', true)
ON CONFLICT (id) DO NOTHING;
