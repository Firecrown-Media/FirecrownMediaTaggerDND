import { db } from "./db";
import { groups, storyCodes, tags } from "@shared/schema";

export async function seedDatabase() {
  console.log("Seeding database with initial data...");

  // Insert groups
  const groupData = [
    { name: "Aviation", code: "AVN", icon: "fas fa-plane", color: "#1976D2" },
    { name: "Marine", code: "MAR", icon: "fas fa-ship", color: "#0288D1" },
    { name: "Astronomy", code: "ASY", icon: "fas fa-star", color: "#512DA8" },
    { name: "Trains", code: "TRN", icon: "fas fa-train", color: "#FF5722" },
  ];

  await db.insert(groups).values(groupData).onConflictDoNothing();

  // Get groups for story codes
  const insertedGroups = await db.select().from(groups);
  const aviationGroup = insertedGroups.find(g => g.code === "AVN");
  const marineGroup = insertedGroups.find(g => g.code === "MAR");
  const astronomyGroup = insertedGroups.find(g => g.code === "ASY");
  const trainsGroup = insertedGroups.find(g => g.code === "TRN");

  // No story codes or predefined tags - these will be created dynamically as needed

  console.log("Database seeding completed!");
}