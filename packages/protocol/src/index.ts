export { LANGUAGE_SETS_MIN_VERSION, MODEL_CATALOG_MIN_VERSION, PROTOCOL_VERSION, TRANSCRIPTION_MODELS_MIN_VERSION, VOCABULARY_MIN_VERSION } from './version';

export { CipherState, MAX_NONCE } from './noise/cipher-state';
export {
  createHandshake,
  MAX_HANDSHAKE_MESSAGE,
  type HandshakeOptions,
  type HandshakeResult,
  type HandshakeState,
} from './noise/handshake-state';
export { NoiseError } from './noise/noise-error';
export type { HandshakePattern } from './noise/patterns';
export { generateKeyPair, publicKeyOf, setAeadProvider, type AeadProvider, type KeyPair } from './noise/primitives';
export { ERROR_CODES, isErrorCode, ProtocolError, type ErrorCode } from './errors';
export { decodeOpeningFrame, encodeOpeningFrame, HandshakeMode, PROLOGUE_PAIR, PROLOGUE_SESSION, type OpeningFrame } from './framing';
export { MAX_PLAINTEXT } from './limits';
export {
  CATALOG_STATES,
  decodeClientMessage,
  decodeServerMessage,
  encodeClientMessage,
  encodeServerMessage,
  DICTATION_LANGUAGES,
  IDENTIFIER_PATTERN,
  isCatalogEntryList,
  isModelName,
  isTranscriptionModelId,
  isTranscriptionModelList,
  LANGUAGES,
  MAX_DEVICE_NAME_CHARS,
  MAX_DICTATION_LANGUAGES,
  MAX_IDENTIFIER_CHARS,
  MAX_MODEL_NAME_CHARS,
  MAX_TEXT_CHARS,
  MAX_TRANSCRIPTION_MODEL_ID_CHARS,
  MAX_TRANSCRIPTION_MODELS,
  MessageTag,
  MODEL_FAMILIES,
  MODEL_OPERATION_OUTCOMES,
  MODEL_OPERATIONS,
  routesDictationLanguages,
  TRANSCRIPTION_MODEL_ID_PATTERN,
  UNKNOWN_MODELS,
  type CatalogEntry,
  type CatalogState,
  type ClientMessage,
  type DictationLanguage,
  type Language,
  type ModelCatalog,
  type ModelFamily,
  type ModelOperation,
  type ModelOperationOutcome,
  type ServerMessage,
  type ServerModels,
  type TranscriptionModelOption,
} from './messages';
export { MAX_NOISE_MESSAGE, REKEY_EVERY, SecureTransport } from './transport/secure-transport';
export { createPairingSecret, encodePairingToken, fingerprint, parsePairingToken, type PairingToken } from './pairing';
export { beginPairing, beginSession, type ClientHandshake, type CompletedHandshake } from './client/client-handshake';
export { closeCodeFor, errorCodeForClose } from './close-codes';
