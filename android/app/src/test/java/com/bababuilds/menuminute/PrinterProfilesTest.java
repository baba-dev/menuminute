package com.bababuilds.menuminute;

import org.junit.Test;
import static org.junit.Assert.*;

public class PrinterProfilesTest {
    @Test public void mtuLimitsAreConservative() {
        assertEquals(20, PrinterProfiles.chunkSize(23));
        assertEquals(20, PrinterProfiles.chunkSize(0));
        assertEquals(61, PrinterProfiles.chunkSize(64));
        assertEquals(120, PrinterProfiles.chunkSize(123));
        assertEquals(120, PrinterProfiles.chunkSize(517));
        for (int mtu = 23; mtu <= 517; mtu++)
            assertTrue(PrinterProfiles.chunkSize(mtu) <= mtu - 3);
    }
    @Test public void knownServicePairsAreDistinct() {
        assertEquals(2, PrinterProfiles.SERVICES.length);
        assertEquals(PrinterProfiles.SERVICES.length, PrinterProfiles.WRITERS.length);
        assertNotEquals(PrinterProfiles.SERVICES[0], PrinterProfiles.SERVICES[1]);
        assertNotEquals(PrinterProfiles.WRITERS[0], PrinterProfiles.WRITERS[1]);
    }
}
