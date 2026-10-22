var ok = false;
try { var f = new File("D:\\huluwa_clone\\logs\\gadget-proof.txt", "a"); f.write("INJECTED pid=" + Process.id + "\n"); f.flush(); f.close(); ok = true; } catch (e) {}
send("GADGET_ALIVE pid=" + Process.id + " filed=" + ok);
