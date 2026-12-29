using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations.Schema;
using System.Linq;
using System.Threading.Tasks;

namespace KeplerCMS.Data.Models
{
    [Table("rewards")]
    public class Rewards
    {
        [Column("id")]
        public int Id { get; set; }

        [Column("item_definitions")]
        public string ItemDefinitions { get; set; }

        [Column("available_from")]
        public DateTime AvailableFrom { get; set; }

        [Column("available_to")]
        public DateTime AvailableTo { get; set; }
        
        [Column("description")]
        public string Description { get; set; }
        [Column("required_streak")]
        public int RequiredStreak { get; set; }
        [Column("badge")]
        public string Badge { get; set; }

        /// <summary>The calendar this reward was made by ("Julekalender 2026"), or null for single rewards.</summary>
        [Column("label")]
        public string Label { get; set; }

        /// <summary>The furni in it; empty for a reward that is only a badge.</summary>
        [NotMapped]
        public List<ItemsDefinitions> ItemsDefinitions { get; set; } = new();
    }
}
