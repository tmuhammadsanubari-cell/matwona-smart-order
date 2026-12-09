import { Inject, Injectable, Optional } from '@nestjs/common';
import type {
  OlseraEnvironment,
  OlseraLang,
  OlseraTestProbeInput,
  OlseraTestProbeResult,
  OlseraTestTokenInput,
  OlseraTestTokenResult,
} from 'shared';
import { OlseraOpenApiProbeAdapter } from './adapters/olsera-openapi-probe.adapter.js';

/**
 * Facade layanan konsol uji Olsera Open API (S3-24).
 * Seluruh pemanggilan HTTP ke Olsera didelegasikan ke `adapters/olsera-openapi-probe.adapter.ts`.
 */
@Injectable()
export class OlseraTestService {
  private readonly adapter: OlseraOpenApiProbeAdapter;

  constructor(@Optional() @Inject(OlseraOpenApiProbeAdapter) adapter?: OlseraOpenApiProbeAdapter) {
    this.adapter = adapter ?? new OlseraOpenApiProbeAdapter();
  }

  getSafeEndpoints() {
    return this.adapter.getSafeEndpoints();
  }

  fetchToken(input: OlseraTestTokenInput): Promise<OlseraTestTokenResult> {
    return this.adapter.fetchToken(input);
  }

  probeReadOnly(input: OlseraTestProbeInput): Promise<OlseraTestProbeResult> {
    return this.adapter.probeReadOnly(input);
  }

  buildSafeReadUrl(
    environment: OlseraEnvironment,
    lang: OlseraLang,
    path: string,
    query?: Record<string, string | number>,
  ): string {
    return this.adapter.buildSafeReadUrl(environment, lang, path, query);
  }
}
