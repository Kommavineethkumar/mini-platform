// Pieces of logs as servers write them. Names, hosts and keys are made up.
export const JAVA = `2026-12-24 14:01:58.101  INFO 8123 --- [nio-8080-exec-1] c.acme.orders.OrderController : Listing orders for customer 311
2026-12-24 14:02:11.482 ERROR 8123 --- [nio-8080-exec-7] c.acme.orders.OrderService : Payment for order 1841 failed after 3012 ms
java.lang.IllegalStateException: Gateway said no
	at com.acme.orders.PaymentClient.charge(PaymentClient.java:88)
	at com.acme.orders.OrderService.pay(OrderService.java:42)
	at java.base/java.lang.Thread.run(Thread.java:1583)
Caused by: java.net.SocketTimeoutException: Read timed out
	at java.base/sun.nio.ch.NioSocketImpl.read(NioSocketImpl.java:278)
	... 14 more
2026-12-24 14:02:12.004  WARN 8123 --- [nio-8080-exec-7] c.acme.orders.OrderService : Trying order 1841 again
2026-12-24 14:02:15.482 ERROR 8123 --- [nio-8080-exec-2] c.acme.orders.OrderService : Payment for order 1902 failed after 3007 ms
java.lang.IllegalStateException: Gateway said no
	at com.acme.orders.PaymentClient.charge(PaymentClient.java:88)
	at com.acme.orders.OrderService.pay(OrderService.java:42)
Caused by: java.net.SocketTimeoutException: Read timed out
	... 14 more
2026-12-24 14:02:16.000 DEBUG 8123 --- [scheduling-1] c.acme.orders.Sweeper : Nothing to do
`;
export const TOMCAT = `24-Dec-2026 09:00:01.120 INFO [main] org.apache.catalina.startup.VersionLoggerListener.log Server version name:   Apache Tomcat/10.1.31
24-Dec-2026 09:00:04.310 INFO [main] org.apache.catalina.startup.Catalina.start Server startup in [3190] milliseconds
24-Dec-2026 09:12:40.007 SEVERE [http-nio-8080-exec-3] org.apache.catalina.core.StandardWrapperValve.invoke Servlet.service() for servlet [orders] in context with path [/shop] threw exception
	java.lang.NullPointerException: Cannot invoke "com.acme.Cart.total()" because "cart" is null
		at com.acme.CartServlet.doGet(CartServlet.java:57)
		at jakarta.servlet.http.HttpServlet.service(HttpServlet.java:564)
printed by some program
24-Dec-2026 09:30:00.000 WARNING [Catalina-utility-1] org.apache.catalina.loader.WebappClassLoaderBase.clearReferencesThreads The web application [shop] appears to have started a thread
`;
export const NGINX_ACCESS = [
  '203.0.113.7 - - [24/Dec/2026:14:02:09 +0530] "GET /api/orders?page=2 HTTP/1.1" 200 5120 "-" "Mozilla/5.0"',
  '203.0.113.7 - ada [24/Dec/2026:14:02:11 +0530] "GET /api/orders/1841/items HTTP/1.1" 502 157 "https://shop.example.com/" "Mozilla/5.0"',
  '198.51.100.4 - - [24/Dec/2026:14:02:12 +0530] "GET /favicon.ico HTTP/2.0" 404 153 "-" "curl/8.5.0"',
];
export const SYSLOG = [
  "Dec 24 14:02:11 web-1 sshd[2210]: Failed password for invalid user admin from 203.0.113.9 port 51122 ssh2",
  "Dec 24 14:02:12 web-1 systemd[1]: Started Daily apt upgrade and clean activities.",
  "Dec 24 14:02:13 web-1 kernel: [81123.120] Out of memory: Killed process 4121 (java)",
];
export const JSON_LINES = [
  '{"level":50,"time":1798120931482,"pid":12,"name":"orders","msg":"payment failed","err":{"type":"Error","stack":"Error: gateway said no\\n    at charge (/srv/app/src/pay.ts:10:3)"}}',
  '{"timestamp":"2026-12-24T14:02:12.101Z","level":"info","message":"listening on 8080"}',
];
