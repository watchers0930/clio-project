import { resourceMetadataResponse } from '@/lib/oauth/resource-metadata';

export const runtime = 'nodejs';

export function GET() {
  return resourceMetadataResponse();
}
