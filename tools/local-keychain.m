// Per-login, on-demand service for locally signed Mini builds. Keep this executable
// independent of Cargo and the embedded UI: Keychain remembers its exact code hash.
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <xpc/xpc.h>

static const char *client = "identifier \"dev.mini.Mini.local.v2\" and certificate leaf = H\"" MINI_LEAF "\"";
static dispatch_source_t idle;

static void resetIdle(void) {
    dispatch_source_set_timer(idle, dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC),
                              DISPATCH_TIME_FOREVER, NSEC_PER_SEC);
}

static OSStatus perform(xpc_object_t request, xpc_object_t reply) {
    const char *op = xpc_dictionary_get_string(request, "op");
    const char *name = xpc_dictionary_get_string(request, "account");
    if (!op || !name || !*name || strlen(name) > 512) return errSecParam;
    NSString *account = [NSString stringWithUTF8String:name];
    if (!account) return errSecParam;
    NSString *label;
    if ([account hasPrefix:@"kek-"]) label = @"Mini data protection key";
    else if ([account hasPrefix:@"relay-env-"]) label = @"Mini remote environment";
    else if ([account hasPrefix:@"relay-"]) label = @"Mini Relay credential";
    else if ([account hasPrefix:@"channels-"]) label = @"Mini channel credential";
    else if ([account hasPrefix:@"mini-probe-"]) label = @"Mini local signing test";
    else return errSecParam;

    NSMutableDictionary *query = [@{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: @"dev.mini.Mini.seal",
        (__bridge id)kSecAttrAccount: account
    } mutableCopy];
    if (!strcmp(op, "read")) {
        query[(__bridge id)kSecReturnData] = @YES;
        CFTypeRef result = NULL;
        OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
        if (status != errSecSuccess) return status;
        NSData *data = CFBridgingRelease(result);
        if (![data isKindOfClass:NSData.class]) return errSecDecode;
        xpc_dictionary_set_data(reply, "data", data.bytes, data.length);
        return errSecSuccess;
    }
    if (!strcmp(op, "create")) {
        size_t length = 0;
        const void *bytes = xpc_dictionary_get_data(request, "data", &length);
        if (!bytes || !length || length > 1024 * 1024) return errSecParam;
        query[(__bridge id)kSecValueData] = [NSData dataWithBytes:bytes length:length];
        query[(__bridge id)kSecAttrLabel] = label;
        return SecItemAdd((__bridge CFDictionaryRef)query, NULL);
    }
    if (!strcmp(op, "delete")) return SecItemDelete((__bridge CFDictionaryRef)query);
    return errSecParam;
}

// The public listener only returns an endpoint. Both listeners authenticate every
// inbound message. Mini verifies the service before sending anything private.
static void listenForClients(xpc_connection_t listener, xpc_endpoint_t endpoint) {
    xpc_connection_set_event_handler(listener, ^(xpc_object_t peer) {
        if (xpc_get_type(peer) != XPC_TYPE_CONNECTION) return;
        if (xpc_connection_set_peer_code_signing_requirement(peer, client) != 0) {
            xpc_connection_cancel(peer);
            return;
        }
        xpc_connection_set_target_queue(peer, dispatch_get_main_queue());
        xpc_connection_set_event_handler(peer, ^(xpc_object_t request) {
            if (xpc_get_type(request) != XPC_TYPE_DICTIONARY) return;
            @autoreleasepool {
                xpc_object_t reply = xpc_dictionary_create_reply(request);
                if (!reply) return;
                OSStatus status = errSecParam;
                const char *op = xpc_dictionary_get_string(request, "op");
                if (!endpoint) {
                    // A first-time Keychain authorization can outlast the idle interval.
                    dispatch_source_set_timer(idle, DISPATCH_TIME_FOREVER, DISPATCH_TIME_FOREVER, 0);
                    status = perform(request, reply);
                } else if (op && !strcmp(op, "connect")) {
                    xpc_dictionary_set_value(reply, "endpoint", endpoint);
                    status = errSecSuccess;
                }
                xpc_dictionary_set_int64(reply, "status", status);
                xpc_connection_send_message(xpc_dictionary_get_remote_connection(request), reply);
                resetIdle();
            }
        });
        xpc_connection_activate(peer);
    });
    xpc_connection_activate(listener);
}

int main(void) {
    dispatch_queue_t queue = dispatch_get_main_queue();
    idle = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, queue);
    dispatch_source_set_event_handler(idle, ^{ exit(0); });
    resetIdle();
    dispatch_activate(idle);
    __attribute__((objc_precise_lifetime)) xpc_connection_t privateListener = xpc_connection_create(NULL, queue);
    listenForClients(privateListener, nil);
    __attribute__((objc_precise_lifetime)) xpc_connection_t service = xpc_connection_create_mach_service(
        "dev.mini.Mini.local.keychain." MINI_LEAF, queue, XPC_CONNECTION_MACH_SERVICE_LISTENER);
    listenForClients(service, xpc_endpoint_create(privateListener));
    dispatch_main();
}
