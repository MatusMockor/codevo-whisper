#include "stt-worker-role.h"

#include <stdlib.h>
#include <string.h>

struct asr_state {
    struct transcribe_session * session;
    int                         supports_vocabulary;
};

static struct cw_reply reply(uint8_t status, const char * text) {
    const struct cw_reply result = { status, text };
    return result;
}

static struct cw_reply answer(void * opaque, const struct cw_frame * frame) {
    struct asr_state *           state = opaque;
    struct transcribe_run_params run;
    transcribe_run_params_init(&run);
    run.language = frame->asr->language[0] == '\0' ? NULL : frame->asr->language;
    if (frame->asr->n_vocabulary > 0 && state->supports_vocabulary) {
        run.vocabulary   = frame->asr->vocabulary;
        run.n_vocabulary = frame->asr->n_vocabulary;
    }
    const transcribe_status status = transcribe_run(state->session, frame->samples, (int) frame->n_samples, &run);
    if (status != TRANSCRIBE_OK) {
        return reply(CW_REPLY_FAILED, transcribe_status_string(status));
    }
    const char * text = transcribe_full_text(state->session);
    if (text == NULL) {
        return reply(CW_REPLY_OK, "");
    }
    if (strlen(text) > CW_MAX_OUTPUT_BYTES) {
        return reply(CW_REPLY_FAILED, "transcript too large");
    }
    return reply(CW_REPLY_OK, text);
}

static void release(void * opaque) {
    struct asr_state * state = opaque;
    transcribe_session_free(state->session);
    free(state);
}

transcribe_status cw_asr_role_open(struct transcribe_model * model, int threads, struct cw_role * out) {
    struct asr_state * state = calloc(1, sizeof *state);
    if (state == NULL) {
        return TRANSCRIBE_ERR_OOM;
    }
    struct transcribe_session_params params;
    transcribe_session_params_init(&params);
    params.n_threads               = threads;
    const transcribe_status status = transcribe_session_init(model, &params, &state->session);
    if (status != TRANSCRIBE_OK) {
        free(state);
        return status;
    }
    state->supports_vocabulary = transcribe_model_supports(model, TRANSCRIBE_FEATURE_VOCABULARY) ? 1 : 0;
    out->kind                  = CW_FRAME_ASR;
    out->state                 = state;
    out->answer                = answer;
    out->release               = release;
    return TRANSCRIBE_OK;
}
