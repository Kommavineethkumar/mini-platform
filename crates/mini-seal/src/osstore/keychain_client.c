#include <Security/Security.h>
#include <xpc/xpc.h>

// Check the running process as well as codesign's on-disk description. A failed
// verification of the opted-in identifier must never select the direct store.
bool mini_seal_matches(const char *text) {
    SecCodeRef self = NULL;
    SecRequirementRef requirement = NULL;
    CFStringRef string = CFStringCreateWithCString(NULL, text, kCFStringEncodingUTF8);
    bool matches = string &&
        SecRequirementCreateWithString(string, 0, &requirement) == errSecSuccess &&
        SecCodeCopySelf(0, &self) == errSecSuccess &&
        SecCodeCheckValidity(self, 0, requirement) == errSecSuccess;
    if (self) CFRelease(self);
    if (requirement) CFRelease(requirement);
    if (string) CFRelease(string);
    return matches;
}

// Takes ownership of the connection. A stalled service must not block startup
// indefinitely, including when a Keychain prompt goes unanswered.
static xpc_object_t exchange(xpc_connection_t connection, const char *requirement,
                             xpc_object_t message, int64_t timeout) {
    if (!connection) return NULL;
    xpc_connection_set_event_handler(connection, ^(xpc_object_t event) { (void)event; });
    int error = -1;
    if (__builtin_available(macOS 12.0, *)) {
        error = xpc_connection_set_peer_code_signing_requirement(connection, requirement);
    }
    xpc_connection_resume(connection);
    xpc_object_t reply = NULL;
    if (!error) {
        dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0,
            dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_DEFAULT, 0));
        xpc_retain(connection);
        dispatch_source_set_event_handler(timer, ^{ xpc_connection_cancel(connection); });
        dispatch_source_set_cancel_handler(timer, ^{ xpc_release(connection); });
        dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, timeout * NSEC_PER_SEC),
                                  DISPATCH_TIME_FOREVER, 0);
        dispatch_resume(timer);
        reply = xpc_connection_send_message_with_reply_sync(connection, message);
        dispatch_source_cancel(timer);
        dispatch_release(timer);
    }
    xpc_connection_cancel(connection);
    xpc_release(connection);
    return reply;
}

static OSStatus status_of(xpc_object_t reply) {
    if (!reply || xpc_get_type(reply) != XPC_TYPE_DICTIONARY) return errSecNotAvailable;
    xpc_object_t status = xpc_dictionary_get_value(reply, "status");
    if (!status || xpc_get_type(status) != XPC_TYPE_INT64) return errSecDecode;
    int64_t value = xpc_int64_get_value(status);
    if (value < INT32_MIN || value > INT32_MAX) return errSecDecode;
    return (OSStatus)value;
}

OSStatus mini_seal_request(const char *service, const char *requirement,
                           const char *operation, const char *account,
                           const uint8_t *secret, size_t length,
                           uint8_t *output, size_t *capacity) {
    // XPC enforces the peer requirement on incoming messages. Only an
    // authenticated reply can provide the non-rebindable anonymous endpoint.
    xpc_object_t hello = xpc_dictionary_create(NULL, NULL, 0);
    xpc_dictionary_set_string(hello, "op", "connect");
    xpc_object_t reply = exchange(xpc_connection_create_mach_service(service, NULL, 0),
                                  requirement, hello, 30);
    xpc_release(hello);
    OSStatus status = status_of(reply);
    if (status != errSecSuccess) goto done;
    xpc_object_t endpoint = xpc_dictionary_get_value(reply, "endpoint");
    if (!endpoint || xpc_get_type(endpoint) != XPC_TYPE_ENDPOINT) {
        status = errSecDecode;
        goto done;
    }
    xpc_connection_t peer = xpc_connection_create_from_endpoint(endpoint);
    xpc_release(reply);
    xpc_object_t request = xpc_dictionary_create(NULL, NULL, 0);
    xpc_dictionary_set_string(request, "op", operation);
    xpc_dictionary_set_string(request, "account", account);
    if (secret) xpc_dictionary_set_data(request, "data", secret, length);
    reply = exchange(peer, requirement, request, 300);
    xpc_release(request);
    status = status_of(reply);
    if (!status && output) {
        xpc_object_t data = xpc_dictionary_get_value(reply, "data");
        if (!data || xpc_get_type(data) != XPC_TYPE_DATA ||
            xpc_data_get_length(data) > *capacity) {
            status = errSecDecode;
        } else {
            *capacity = xpc_data_get_length(data);
            if (xpc_data_get_bytes(data, output, 0, *capacity) != *capacity)
                status = errSecDecode;
        }
    }
done:
    if (reply) xpc_release(reply);
    return status;
}
